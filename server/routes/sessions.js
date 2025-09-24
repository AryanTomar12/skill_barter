const express = require('express');
const { body, validationResult, query } = require('express-validator');
const Session = require('../models/Session');
const User = require('../models/User');
const { TokenTransaction, TokenConfig } = require('../models/Token');
const { auth } = require('../middleware/auth');

const router = express.Router();

// @route   POST /api/sessions/request
// @desc    Request a learning session
// @access  Private
router.post('/request', auth, [
  body('mentorId')
    .notEmpty()
    .isMongoId()
    .withMessage('Valid mentor ID is required'),
  body('skillName')
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Skill name is required'),
  body('skillCategory')
    .isIn(['Programming', 'Design', 'Marketing', 'Language', 'Music', 'Art', 'Business', 'Other'])
    .withMessage('Valid skill category is required'),
  body('skillLevel')
    .isIn(['Beginner', 'Intermediate', 'Advanced', 'Expert'])
    .withMessage('Valid skill level is required'),
  body('scheduledTime')
    .isISO8601()
    .withMessage('Valid scheduled time is required'),
  body('duration')
    .isInt({ min: 30, max: 180 })
    .withMessage('Duration must be between 30 and 180 minutes'),
  body('title')
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Session title is required'),
  body('description')
    .trim()
    .isLength({ min: 10, max: 1000 })
    .withMessage('Description must be between 10 and 1000 characters')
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
      mentorId,
      skillName,
      skillCategory,
      skillLevel,
      scheduledTime,
      duration,
      title,
      description
    } = req.body;

    // Validate mentor exists and has the required skill
    const mentor = await User.findById(mentorId);
    if (!mentor || !mentor.isActive) {
      return res.status(404).json({ message: 'Mentor not found' });
    }

    if (mentorId === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot request session with yourself' });
    }

    // Check if mentor has the skill
    const hasSkill = mentor.skillsToTeach.some(skill => 
      skill.name.toLowerCase() === skillName.toLowerCase() &&
      skill.category === skillCategory
    );

    if (!hasSkill) {
      return res.status(400).json({ 
        message: 'Mentor does not teach this skill' 
      });
    }

    // Calculate session cost
    const sessionCost = TokenConfig.calculateSessionCost(
      { level: skillLevel },
      duration,
      mentor.rating.average
    );

    // Check if user has enough tokens
    if (req.user.tokens < sessionCost) {
      return res.status(400).json({
        message: 'Insufficient tokens',
        required: sessionCost,
        available: req.user.tokens
      });
    }

    // Check if scheduled time is in the future
    const scheduledDate = new Date(scheduledTime);
    if (scheduledDate <= new Date()) {
      return res.status(400).json({
        message: 'Session must be scheduled in the future'
      });
    }

    // Check for scheduling conflicts
    const conflictingSession = await Session.findOne({
      $or: [
        { mentor: mentorId },
        { learner: req.user._id }
      ],
      status: { $in: ['confirmed', 'pending'] },
      scheduledTime: {
        $gte: new Date(scheduledDate.getTime() - (duration * 60000)),
        $lte: new Date(scheduledDate.getTime() + (duration * 60000))
      }
    });

    if (conflictingSession) {
      return res.status(400).json({
        message: 'Time slot conflicts with existing session'
      });
    }

    // Create session
    const session = new Session({
      title,
      description,
      mentor: mentorId,
      learner: req.user._id,
      skill: {
        name: skillName,
        category: skillCategory,
        level: skillLevel
      },
      scheduledTime: scheduledDate,
      duration,
      tokenCost: sessionCost,
      status: 'pending'
    });

    await session.save();

    // Populate session for response
    await session.populate('mentor learner', 'username firstName lastName avatar rating');

    res.status(201).json({
      message: 'Session request sent successfully',
      session
    });

  } catch (error) {
    console.error('Session request error:', error);
    res.status(500).json({
      message: 'Server error creating session request',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   PUT /api/sessions/:id/respond
// @desc    Respond to a session request (accept/reject)
// @access  Private
router.put('/:id/respond', auth, [
  body('response')
    .isIn(['accept', 'reject'])
    .withMessage('Response must be accept or reject'),
  body('message')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Message must be less than 500 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const session = await Session.findById(req.params.id)
      .populate('mentor learner', 'username firstName lastName tokens');

    if (!session) {
      return res.status(404).json({ message: 'Session not found' });
    }

    // Only mentor can respond to session requests
    if (session.mentor._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Only mentor can respond to session requests' });
    }

    if (session.status !== 'pending') {
      return res.status(400).json({ message: 'Session request already responded to' });
    }

    const { response, message } = req.body;

    if (response === 'accept') {
      // Check if learner still has enough tokens
      if (session.learner.tokens < session.tokenCost) {
        return res.status(400).json({
          message: 'Learner no longer has sufficient tokens'
        });
      }

      // Deduct tokens from learner
      await TokenTransaction.recordSpending(
        session.learner._id,
        session.tokenCost,
        session._id,
        `Payment for session: ${session.title}`,
        {
          sessionTitle: session.title,
          skillName: session.skill.name,
          partnerUsername: session.mentor.username
        }
      );

      session.status = 'confirmed';
      
      // Generate meeting room
      await session.generateMeetingRoom();

      // Add to chat if message provided
      if (message) {
        await session.addChatMessage(req.user._id, message, 'system');
      }

    } else {
      session.status = 'cancelled';
      session.cancellation = {
        cancelledBy: req.user._id,
        reason: message || 'Rejected by mentor',
        cancelledAt: new Date()
      };
    }

    await session.save();
    await session.populate('mentor learner', 'username firstName lastName avatar rating');

    res.json({
      message: `Session ${response}ed successfully`,
      session
    });

  } catch (error) {
    console.error('Session response error:', error);
    res.status(500).json({
      message: 'Server error responding to session',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/sessions/my
// @desc    Get user's sessions
// @access  Private
router.get('/my', auth, [
  query('status').optional().isIn(['pending', 'confirmed', 'in-progress', 'completed', 'cancelled']),
  query('role').optional().isIn(['mentor', 'learner', 'all']),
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
      status,
      role = 'all',
      page = 1,
      limit = 20
    } = req.query;

    // Build query
    let sessionQuery = {};

    if (role === 'mentor') {
      sessionQuery.mentor = req.user._id;
    } else if (role === 'learner') {
      sessionQuery.learner = req.user._id;
    } else {
      sessionQuery.$or = [
        { mentor: req.user._id },
        { learner: req.user._id }
      ];
    }

    if (status) {
      sessionQuery.status = status;
    }

    const skip = (page - 1) * limit;

    const sessions = await Session.find(sessionQuery)
      .populate('mentor learner', 'username firstName lastName avatar rating')
      .sort({ scheduledTime: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Session.countDocuments(sessionQuery);

    res.json({
      sessions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('Get sessions error:', error);
    res.status(500).json({
      message: 'Server error getting sessions',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/sessions/:id
// @desc    Get session details
// @access  Private
router.get('/:id', auth, async (req, res) => {
  try {
    const session = await Session.findById(req.params.id)
      .populate('mentor learner', 'username firstName lastName avatar rating location preferences');

    if (!session) {
      return res.status(404).json({ message: 'Session not found' });
    }

    // Check if user is part of this session
    const isParticipant = session.mentor._id.toString() === req.user._id.toString() ||
                         session.learner._id.toString() === req.user._id.toString();

    if (!isParticipant) {
      return res.status(403).json({ message: 'Access denied' });
    }

    res.json({ session });

  } catch (error) {
    console.error('Get session error:', error);
    res.status(500).json({
      message: 'Server error getting session',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   PUT /api/sessions/:id/cancel
// @desc    Cancel a session
// @access  Private
router.put('/:id/cancel', auth, [
  body('reason')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Reason must be less than 500 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const session = await Session.findById(req.params.id)
      .populate('mentor learner', 'username tokens');

    if (!session) {
      return res.status(404).json({ message: 'Session not found' });
    }

    // Check if user is part of this session
    const isParticipant = session.mentor._id.toString() === req.user._id.toString() ||
                         session.learner._id.toString() === req.user._id.toString();

    if (!isParticipant) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (session.status === 'cancelled' || session.status === 'completed') {
      return res.status(400).json({ message: 'Session cannot be cancelled' });
    }

    const { reason } = req.body;

    // Calculate refund
    const refundAmount = session.calculateRefund();

    // Issue refund if applicable
    if (refundAmount > 0) {
      await TokenTransaction.recordRefund(
        session.learner._id,
        refundAmount,
        session._id,
        `Refund for cancelled session: ${session.title}`,
        {
          sessionTitle: session.title,
          skillName: session.skill.name,
          partnerUsername: session.mentor.username,
          refundPercentage: Math.round((refundAmount / session.tokenCost) * 100)
        }
      );
    }

    // Update session
    session.status = 'cancelled';
    session.cancellation = {
      cancelledBy: req.user._id,
      reason: reason || 'Cancelled by user',
      cancelledAt: new Date(),
      refundIssued: refundAmount > 0
    };

    await session.save();

    res.json({
      message: 'Session cancelled successfully',
      refundAmount,
      session
    });

  } catch (error) {
    console.error('Cancel session error:', error);
    res.status(500).json({
      message: 'Server error cancelling session',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   POST /api/sessions/:id/feedback
// @desc    Submit session feedback
// @access  Private
router.post('/:id/feedback', auth, [
  body('rating')
    .isInt({ min: 1, max: 5 })
    .withMessage('Rating must be between 1 and 5'),
  body('comment')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Comment must be less than 500 characters'),
  body('skills')
    .optional()
    .isArray()
    .withMessage('Skills must be an array'),
  body('teachingQuality')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Teaching quality must be between 1 and 5'),
  body('patience')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Patience must be between 1 and 5'),
  body('knowledge')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Knowledge must be between 1 and 5')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const session = await Session.findById(req.params.id)
      .populate('mentor learner', 'username rating statistics');

    if (!session) {
      return res.status(404).json({ message: 'Session not found' });
    }

    if (session.status !== 'completed') {
      return res.status(400).json({ message: 'Can only provide feedback for completed sessions' });
    }

    const isMentor = session.mentor._id.toString() === req.user._id.toString();
    const isLearner = session.learner._id.toString() === req.user._id.toString();

    if (!isMentor && !isLearner) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const {
      rating,
      comment,
      skills,
      teachingQuality,
      patience,
      knowledge
    } = req.body;

    // Check if feedback already submitted
    if (isMentor && session.feedback.mentorFeedback.rating) {
      return res.status(400).json({ message: 'Feedback already submitted' });
    }
    if (isLearner && session.feedback.learnerFeedback.rating) {
      return res.status(400).json({ message: 'Feedback already submitted' });
    }

    const feedbackData = {
      rating,
      comment,
      submittedAt: new Date()
    };

    if (isMentor) {
      feedbackData.skills = skills;
      session.feedback.mentorFeedback = feedbackData;
    } else {
      feedbackData.teachingQuality = teachingQuality;
      feedbackData.patience = patience;
      feedbackData.knowledge = knowledge;
      session.feedback.learnerFeedback = feedbackData;
    }

    await session.save();

    // Update user ratings
    const targetUser = isMentor ? session.learner : session.mentor;
    const currentRating = targetUser.rating;
    const newCount = currentRating.count + 1;
    const newAverage = ((currentRating.average * currentRating.count) + rating) / newCount;

    targetUser.rating = {
      average: Math.round(newAverage * 100) / 100, // Round to 2 decimal places
      count: newCount
    };

    await targetUser.save();

    // Award feedback bonus
    await TokenTransaction.recordBonus(
      req.user._id,
      'bonus_feedback',
      1,
      'Bonus for providing session feedback',
      {
        sessionTitle: session.title,
        skillName: session.skill.name
      }
    );

    // If mentor feedback and session was successful, award tokens to mentor
    if (isMentor && rating >= 4) {
      const mentorEarnings = TokenConfig.calculateMentorEarnings(session.tokenCost);
      await TokenTransaction.recordEarning(
        session.mentor._id,
        mentorEarnings,
        session._id,
        `Earnings from teaching session: ${session.title}`,
        {
          sessionTitle: session.title,
          skillName: session.skill.name,
          partnerUsername: session.learner.username
        }
      );
    }

    res.json({
      message: 'Feedback submitted successfully',
      feedback: feedbackData
    });

  } catch (error) {
    console.error('Submit feedback error:', error);
    res.status(500).json({
      message: 'Server error submitting feedback',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;
