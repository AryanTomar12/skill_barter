const express = require('express');
const { query, validationResult } = require('express-validator');
const { TokenTransaction, TokenConfig } = require('../models/Token');
const { auth } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/tokens/transactions
// @desc    Get user's token transaction history
// @access  Private
router.get('/transactions', auth, [
  query('type').optional().isIn([
    'earned_teaching', 'spent_learning', 'bonus_signup', 'bonus_referral',
    'bonus_feedback', 'bonus_streak', 'refund_cancellation', 'penalty_noshow',
    'admin_adjustment', 'reward_achievement'
  ]),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const {
      type,
      page = 1,
      limit = 20
    } = req.query;

    // Build query
    const query = { user: req.user._id };
    if (type) {
      query.type = type;
    }

    const skip = (page - 1) * limit;

    const transactions = await TokenTransaction.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('relatedSession', 'title skill')
      .populate('relatedUser', 'username firstName lastName');

    const total = await TokenTransaction.countDocuments(query);

    // Get transaction summaries
    const transactionSummaries = transactions.map(transaction => ({
      ...transaction.getSummary(),
      relatedSession: transaction.relatedSession ? {
        id: transaction.relatedSession._id,
        title: transaction.relatedSession.title,
        skill: transaction.relatedSession.skill
      } : null,
      relatedUser: transaction.relatedUser ? {
        id: transaction.relatedUser._id,
        username: transaction.relatedUser.username,
        name: `${transaction.relatedUser.firstName} ${transaction.relatedUser.lastName}`
      } : null
    }));

    res.json({
      transactions: transactionSummaries,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      currentBalance: req.user.tokens
    });

  } catch (error) {
    console.error('Get transactions error:', error);
    res.status(500).json({
      message: 'Server error getting transactions',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/tokens/balance
// @desc    Get current token balance and statistics
// @access  Private
router.get('/balance', auth, async (req, res) => {
  try {
    // Get transaction statistics
    const stats = await TokenTransaction.aggregate([
      { $match: { user: req.user._id } },
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' }
        }
      }
    ]);

    // Calculate totals
    const totalEarned = stats
      .filter(s => ['earned_teaching', 'bonus_signup', 'bonus_referral', 'bonus_feedback', 'bonus_streak', 'reward_achievement', 'refund_cancellation'].includes(s._id))
      .reduce((sum, s) => sum + s.totalAmount, 0);

    const totalSpent = Math.abs(stats
      .filter(s => ['spent_learning', 'penalty_noshow'].includes(s._id))
      .reduce((sum, s) => sum + s.totalAmount, 0));

    // Get recent activity (last 7 days)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const recentActivity = await TokenTransaction.find({
      user: req.user._id,
      createdAt: { $gte: sevenDaysAgo }
    }).sort({ createdAt: -1 }).limit(5);

    res.json({
      currentBalance: req.user.tokens,
      statistics: {
        totalEarned,
        totalSpent,
        netGain: totalEarned - totalSpent,
        transactionCount: stats.reduce((sum, s) => sum + s.count, 0)
      },
      recentActivity: recentActivity.map(t => t.getSummary()),
      breakdown: stats.reduce((acc, stat) => {
        acc[stat._id] = {
          count: stat.count,
          amount: stat.totalAmount
        };
        return acc;
      }, {})
    });

  } catch (error) {
    console.error('Get balance error:', error);
    res.status(500).json({
      message: 'Server error getting balance',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/tokens/pricing
// @desc    Get token pricing information
// @access  Public
router.get('/pricing', async (req, res) => {
  try {
    const { skill, duration = 60, mentorRating = 0 } = req.query;

    let estimatedCost = null;
    if (skill) {
      const skillLevel = req.query.level || 'Intermediate';
      estimatedCost = TokenConfig.calculateSessionCost(
        { level: skillLevel },
        parseInt(duration),
        parseFloat(mentorRating)
      );
    }

    res.json({
      baseCosts: TokenConfig.baseCosts,
      bonuses: TokenConfig.bonuses,
      penalties: TokenConfig.penalties,
      estimatedCost,
      explanation: {
        baseCost: 'Base cost depends on skill level',
        durationMultiplier: 'Cost scales with session duration (base: 60 minutes)',
        ratingMultiplier: 'High-rated mentors can charge premium rates',
        mentorEarnings: 'Mentors earn 80% of session cost upon successful completion'
      }
    });

  } catch (error) {
    console.error('Get pricing error:', error);
    res.status(500).json({
      message: 'Server error getting pricing',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/tokens/leaderboard
// @desc    Get token leaderboard
// @access  Public
router.get('/leaderboard', [
  query('type').optional().isIn(['earned', 'balance', 'sessions']),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { type = 'balance', limit = 10 } = req.query;

    let leaderboard = [];

    if (type === 'balance') {
      // Top users by current token balance
      const User = require('../models/User');
      leaderboard = await User.find({ isActive: true })
        .select('username firstName lastName avatar tokens statistics')
        .sort({ tokens: -1 })
        .limit(limit);

    } else if (type === 'earned') {
      // Top earners (total tokens earned)
      const topEarners = await TokenTransaction.aggregate([
        {
          $match: {
            type: { $in: ['earned_teaching', 'bonus_signup', 'bonus_referral', 'bonus_feedback', 'bonus_streak', 'reward_achievement'] }
          }
        },
        {
          $group: {
            _id: '$user',
            totalEarned: { $sum: '$amount' }
          }
        },
        { $sort: { totalEarned: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'user'
          }
        },
        { $unwind: '$user' },
        {
          $match: {
            'user.isActive': true
          }
        },
        {
          $project: {
            username: '$user.username',
            firstName: '$user.firstName',
            lastName: '$user.lastName',
            avatar: '$user.avatar',
            totalEarned: 1,
            statistics: '$user.statistics'
          }
        }
      ]);

      leaderboard = topEarners;

    } else if (type === 'sessions') {
      // Top users by sessions completed
      const User = require('../models/User');
      leaderboard = await User.find({ isActive: true })
        .select('username firstName lastName avatar statistics tokens')
        .sort({ 'statistics.sessionsCompleted': -1 })
        .limit(limit);
    }

    res.json({
      leaderboard,
      type,
      timestamp: new Date()
    });

  } catch (error) {
    console.error('Get leaderboard error:', error);
    res.status(500).json({
      message: 'Server error getting leaderboard',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   POST /api/tokens/gift
// @desc    Gift tokens to another user (admin only or special events)
// @access  Private
router.post('/gift', auth, async (req, res) => {
  try {
    // This would typically be admin-only or for special promotional events
    // For now, we'll return a placeholder response
    res.status(501).json({
      message: 'Token gifting feature coming soon!'
    });

  } catch (error) {
    console.error('Gift tokens error:', error);
    res.status(500).json({
      message: 'Server error gifting tokens',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;
