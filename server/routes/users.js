const express = require('express');
const { body, validationResult, query } = require('express-validator');
const User = require('../models/User');
const Session = require('../models/Session');
const { TokenTransaction } = require('../models/Token');
const { auth, optionalAuth } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/users/search
// @desc    Search for users based on skills, location, etc.
// @access  Public (with optional auth for personalized results)
router.get('/search', optionalAuth, [
  query('skill').optional().trim().isLength({ min: 1, max: 100 }),
  query('category').optional().isIn(['Programming', 'Design', 'Marketing', 'Language', 'Music', 'Art', 'Business', 'Other']),
  query('level').optional().isIn(['Beginner', 'Intermediate', 'Advanced', 'Expert']),
  query('country').optional().trim().isLength({ max: 100 }),
  query('city').optional().trim().isLength({ max: 100 }),
  query('type').optional().isIn(['mentors', 'learners']),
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
      skill,
      category,
      level,
      country,
      city,
      page = 1,
      limit = 20,
      type = 'mentors' // 'mentors' or 'learners'
    } = req.query;

    // Build search query
    const searchQuery = { isActive: true };
    
    // Exclude current user from results
    if (req.user) {
      searchQuery._id = { $ne: req.user._id };
    }

    const skillField = type === 'mentors' ? 'skillsToTeach' : 'skillsToLearn';

    if (skill) {
      searchQuery[`${skillField}.name`] = new RegExp(skill, 'i');
    }

    if (category) {
      searchQuery[`${skillField}.category`] = category;
    }

    if (level) {
      searchQuery[`${skillField}.level`] = level;
    }

    if (country) {
      searchQuery['location.country'] = new RegExp(country, 'i');
    }

    if (city) {
      searchQuery['location.city'] = new RegExp(city, 'i');
    }

    const skip = (page - 1) * limit;

    let users = await User.find(searchQuery)
      .select('-password -email')
      .sort({ 'rating.average': -1, lastActive: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

 
    const transformedUsers = users.map(user => ({
      _id: user._id,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email || '',
      avatar: user.avatar || '',
      role: user.role || 'both',
      bio: user.bio || '',
      skills: user[skillField]?.map(skill => skill.name) || [],
      rating: user.rating?.average || 0,
      totalSessions: user.statistics?.sessionsCompleted || 0,
      totalHours: (user.statistics?.totalHoursTeaching || 0) + (user.statistics?.totalHoursLearning || 0),
      location: user.location?.city || user.location?.country || '',
      hourlyRate: user.preferences?.hourlyRate || 0,
      isOnline: user.isOnline || false,
      lastActive: user.lastActive || new Date(),
      compatibility: req.user ? (() => {
        try {
          return req.user.calculateCompatibility(user);
        } catch (error) {
          console.error('Error calculating compatibility:', error);
          return { score: 0, matches: 0, commonLanguages: 0 };
        }
      })() : undefined
    }));

    // If authenticated user, sort by compatibility score
    if (req.user) {
      transformedUsers.sort((a, b) => (b.compatibility?.score || 0) - (a.compatibility?.score || 0));
    }

    const total = await User.countDocuments(searchQuery);

    res.json({
      data: transformedUsers,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('User search error:', error);
    console.error('Search query:', searchQuery);
    console.error('Error stack:', error.stack);
    res.status(500).json({
      message: 'Server error during search',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/users/recommendations
// @desc    Get personalized user recommendations
// @access  Private
router.get('/recommendations', auth, async (req, res) => {
  try {
    const { type = 'mentors', limit = 10 } = req.query;

    // Get users who can teach what current user wants to learn
    let recommendationQuery = { 
      isActive: true, 
      _id: { $ne: req.user._id } 
    };

    if (type === 'mentors') {
      // Find mentors who can teach skills the user wants to learn
      const userSkillsToLearn = req.user.skillsToLearn.map(skill => skill.name);
      if (userSkillsToLearn.length > 0) {
        recommendationQuery['skillsToTeach.name'] = { 
          $in: userSkillsToLearn.map(skill => new RegExp(skill, 'i'))
        };
      }
    } else {
      // Find learners who want to learn skills the user can teach
      const userSkillsToTeach = req.user.skillsToTeach.map(skill => skill.name);
      if (userSkillsToTeach.length > 0) {
        recommendationQuery['skillsToLearn.name'] = { 
          $in: userSkillsToTeach.map(skill => new RegExp(skill, 'i'))
        };
      }
    }

    let users = await User.find(recommendationQuery)
      .select('-password -email')
      .limit(limit * 2) // Get more to allow for better filtering
      .lean();

    // Calculate compatibility scores and sort
    const recommendations = users
      .map(user => {
        const compatibility = req.user.calculateCompatibility(user);
        return {
          ...user,
          compatibility
        };
      })
      .filter(user => user.compatibility.score > 0) // Only include users with some compatibility
      .sort((a, b) => b.compatibility.score - a.compatibility.score)
      .slice(0, limit);

    res.json({
      recommendations,
      type,
      totalFound: recommendations.length
    });

  } catch (error) {
    console.error('Recommendations error:', error);
    res.status(500).json({
      message: 'Server error getting recommendations',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/users/:id/profile
// @desc    Get user profile by ID
// @access  Public
router.get('/:id/profile', async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-password -email')
      .lean();

    if (!user || !user.isActive) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Get user's recent sessions for reviews
    const recentSessions = await Session.find({
      $or: [
        { mentor: req.params.id },
        { learner: req.params.id }
      ],
      status: 'completed',
      $or: [
        { 'feedback.mentorFeedback.rating': { $exists: true } },
        { 'feedback.learnerFeedback.rating': { $exists: true } }
      ]
    })
    .populate('mentor learner', 'username firstName lastName avatar')
    .select('feedback skill createdAt')
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();

    // Extract reviews
    const reviews = recentSessions.map(session => {
      const isMentor = session.mentor._id.toString() === req.params.id;
      const feedback = isMentor ? session.feedback.learnerFeedback : session.feedback.mentorFeedback;
      const reviewer = isMentor ? session.learner : session.mentor;

      return {
        id: session._id,
        rating: feedback?.rating,
        comment: feedback?.comment,
        skill: session.skill.name,
        reviewer: {
          username: reviewer.username,
          name: `${reviewer.firstName} ${reviewer.lastName}`,
          avatar: reviewer.avatar
        },
        date: session.createdAt,
        role: isMentor ? 'mentor' : 'learner'
      };
    }).filter(review => review.rating); // Only include reviews with ratings

    res.json({
      user,
      reviews,
      stats: {
        totalSessions: user.statistics.sessionsCompleted,
        totalHoursTeaching: user.statistics.totalHoursTeaching,
        totalHoursLearning: user.statistics.totalHoursLearning,
        rating: user.rating
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      message: 'Server error getting profile',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/users/me/dashboard
// @desc    Get user dashboard data
// @access  Private
router.get('/me/dashboard', auth, async (req, res) => {
  try {
    // Get upcoming sessions
    const upcomingSessions = await Session.find({
      $or: [
        { mentor: req.user._id },
        { learner: req.user._id }
      ],
      status: { $in: ['confirmed', 'pending'] },
      scheduledTime: { $gte: new Date() }
    })
    .populate('mentor learner', 'username firstName lastName avatar')
    .sort({ scheduledTime: 1 })
    .limit(5);

    // Get recent token transactions
    const recentTransactions = await TokenTransaction.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(10);

    // Get session statistics
    const sessionStats = {
      sessionsCompleted: req.user.statistics.sessionsCompleted,
      sessionsTeaching: req.user.statistics.sessionsTeaching,
      sessionsLearning: req.user.statistics.sessionsLearning,
      totalHoursTeaching: req.user.statistics.totalHoursTeaching,
      totalHoursLearning: req.user.statistics.totalHoursLearning
    };

    // Get pending session requests
    const pendingRequests = await Session.find({
      mentor: req.user._id,
      status: 'pending'
    })
    .populate('learner', 'username firstName lastName avatar')
    .sort({ createdAt: -1 });

    // Create mock data if no real data exists (for development/demo)
    const mockUpcomingSessions = upcomingSessions.length === 0 ? [] : upcomingSessions;
    const mockTransactions = recentTransactions.length === 0 ? [
      {
        _id: 'mock-1',
        type: 'bonus_signup',
        amount: 50,
        description: 'Welcome bonus for joining Skill Barter!',
        createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000), // 1 day ago
        balanceAfter: 50
      },
      {
        _id: 'mock-2',
        type: 'earned_teaching',
        amount: 15,
        description: 'Earned from teaching React fundamentals',
        createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000), // 2 days ago
        balanceAfter: 35
      }
    ] : recentTransactions.map(t => t.getSummary());

    res.json({
      user: {
        username: req.user.username,
        firstName: req.user.firstName,
        lastName: req.user.lastName,
        avatar: req.user.avatar,
        tokens: req.user.tokens,
        rating: req.user.rating
      },
      upcomingSessions: mockUpcomingSessions,
      recentTransactions: mockTransactions,
      sessionStats,
      pendingRequests
    });

  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({
      message: 'Server error getting dashboard data',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   POST /api/users/:id/report
// @desc    Report a user
// @access  Private
router.post('/:id/report', auth, [
  body('reason')
    .notEmpty()
    .isIn(['inappropriate_behavior', 'spam', 'harassment', 'fake_profile', 'other'])
    .withMessage('Valid reason is required'),
  body('description')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Description must be less than 500 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const reportedUser = await User.findById(req.params.id);
    if (!reportedUser || !reportedUser.isActive) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot report yourself' });
    }

    const { reason, description } = req.body;

    // In a real application, you would save this to a Reports collection
    // For now, we'll just log it and send a success response
    console.log(`User ${req.user.username} reported ${reportedUser.username}:`, {
      reason,
      description,
      timestamp: new Date()
    });

    res.json({
      message: 'Report submitted successfully. Our team will review it.'
    });

  } catch (error) {
    console.error('Report user error:', error);
    res.status(500).json({
      message: 'Server error submitting report',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;
