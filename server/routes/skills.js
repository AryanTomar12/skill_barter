const express = require('express');
const { query, validationResult } = require('express-validator');
const User = require('../models/User');
const Session = require('../models/Session');
const { optionalAuth } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/skills/categories
// @desc    Get all skill categories with counts
// @access  Public
router.get('/categories', async (req, res) => {
  try {
    const categories = [
      'Programming',
      'Design', 
      'Marketing',
      'Language',
      'Music',
      'Art',
      'Business',
      'Other'
    ];

    // Get counts for each category
    const categoryCounts = await Promise.all(
      categories.map(async (category) => {
        const mentorCount = await User.countDocuments({
          isActive: true,
          'skillsToTeach.category': category
        });

        const learnerCount = await User.countDocuments({
          isActive: true,
          'skillsToLearn.category': category
        });

        const sessionCount = await Session.countDocuments({
          'skill.category': category,
          status: 'completed'
        });

        return {
          name: category,
          mentorCount,
          learnerCount,
          sessionCount,
          totalUsers: mentorCount + learnerCount
        };
      })
    );

    // Sort by total users descending
    categoryCounts.sort((a, b) => b.totalUsers - a.totalUsers);

    res.json({
      categories: categoryCounts,
      totalCategories: categories.length
    });

  } catch (error) {
    console.error('Get categories error:', error);
    res.status(500).json({
      message: 'Server error getting categories',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/skills/popular
// @desc    Get popular skills
// @access  Public
router.get('/popular', [
  query('category').optional().isIn(['Programming', 'Design', 'Marketing', 'Language', 'Music', 'Art', 'Business', 'Other']),
  query('type').optional().isIn(['teaching', 'learning', 'both']),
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

    const { category, type = 'both', limit = 20 } = req.query;

    // Build aggregation pipeline
    let pipeline = [];

    // Match active users
    pipeline.push({
      $match: { isActive: true }
    });

    // Prepare skill fields to process
    let skillFields = [];
    if (type === 'teaching' || type === 'both') {
      skillFields.push('skillsToTeach');
    }
    if (type === 'learning' || type === 'both') {
      skillFields.push('skillsToLearn');
    }

    // Create union of all skills
    pipeline.push({
      $project: {
        skills: {
          $concatArrays: skillFields.map(field => `$${field}`)
        }
      }
    });

    // Unwind skills array
    pipeline.push({ $unwind: '$skills' });

    // Filter by category if specified
    if (category) {
      pipeline.push({
        $match: { 'skills.category': category }
      });
    }

    // Group by skill name and count
    pipeline.push({
      $group: {
        _id: {
          name: '$skills.name',
          category: '$skills.category'
        },
        count: { $sum: 1 },
        levels: { $addToSet: '$skills.level' }
      }
    });

    // Sort by count and limit
    pipeline.push({ $sort: { count: -1 } });
    pipeline.push({ $limit: limit });

    // Reshape output
    pipeline.push({
      $project: {
        _id: 0,
        name: '$_id.name',
        category: '$_id.category',
        count: 1,
        levels: 1
      }
    });

    const popularSkills = await User.aggregate(pipeline);

    // Get session counts for these skills
    const skillsWithSessions = await Promise.all(
      popularSkills.map(async (skill) => {
        const sessionCount = await Session.countDocuments({
          'skill.name': new RegExp(skill.name, 'i'),
          status: 'completed'
        });

        return {
          ...skill,
          sessionCount
        };
      })
    );

    res.json({
      skills: skillsWithSessions,
      filters: {
        category: category || 'all',
        type,
        limit
      }
    });

  } catch (error) {
    console.error('Get popular skills error:', error);
    res.status(500).json({
      message: 'Server error getting popular skills',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/skills/search
// @desc    Search for skills
// @access  Public
router.get('/search', [
  query('q').notEmpty().withMessage('Search query is required'),
  query('category').optional().isIn(['Programming', 'Design', 'Marketing', 'Language', 'Music', 'Art', 'Business', 'Other']),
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

    const { q, category, limit = 20 } = req.query;

    // Build aggregation pipeline
    let pipeline = [];

    // Match active users
    pipeline.push({
      $match: { isActive: true }
    });

    // Create union of teaching and learning skills
    pipeline.push({
      $project: {
        skills: {
          $concatArrays: ['$skillsToTeach', '$skillsToLearn']
        }
      }
    });

    // Unwind skills
    pipeline.push({ $unwind: '$skills' });

    // Text search on skill names
    let matchConditions = {
      'skills.name': new RegExp(q, 'i')
    };

    if (category) {
      matchConditions['skills.category'] = category;
    }

    pipeline.push({ $match: matchConditions });

    // Group and count
    pipeline.push({
      $group: {
        _id: {
          name: '$skills.name',
          category: '$skills.category'
        },
        count: { $sum: 1 },
        levels: { $addToSet: '$skills.level' }
      }
    });

    // Sort by relevance (exact matches first, then by count)
    pipeline.push({
      $addFields: {
        exactMatch: {
          $cond: [
            { $eq: [{ $toLower: '$_id.name' }, q.toLowerCase()] },
            1,
            0
          ]
        }
      }
    });

    pipeline.push({
      $sort: {
        exactMatch: -1,
        count: -1
      }
    });

    pipeline.push({ $limit: limit });

    // Reshape output
    pipeline.push({
      $project: {
        _id: 0,
        name: '$_id.name',
        category: '$_id.category',
        count: 1,
        levels: 1,
        exactMatch: 1
      }
    });

    const searchResults = await User.aggregate(pipeline);

    res.json({
      results: searchResults,
      query: q,
      category: category || 'all',
      totalFound: searchResults.length
    });

  } catch (error) {
    console.error('Search skills error:', error);
    res.status(500).json({
      message: 'Server error searching skills',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/skills/recommendations
// @desc    Get skill recommendations for user
// @access  Private
router.get('/recommendations', optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const { type = 'learn', limit = 10 } = req.query;

    let recommendations = [];

    if (type === 'learn') {
      // Recommend skills to learn based on what user teaches and popular complementary skills
      const userTeachingSkills = req.user.skillsToTeach.map(skill => skill.name.toLowerCase());
      const userLearningSkills = req.user.skillsToLearn.map(skill => skill.name.toLowerCase());

      // Find users who teach what current user teaches, and see what they also learn
      const complementarySkills = await User.aggregate([
        {
          $match: {
            isActive: true,
            _id: { $ne: req.user._id },
            'skillsToTeach.name': {
              $in: userTeachingSkills.map(skill => new RegExp(skill, 'i'))
            }
          }
        },
        { $unwind: '$skillsToLearn' },
        {
          $match: {
            'skillsToLearn.name': {
              $nin: [...userTeachingSkills, ...userLearningSkills].map(skill => new RegExp(skill, 'i'))
            }
          }
        },
        {
          $group: {
            _id: {
              name: '$skillsToLearn.name',
              category: '$skillsToLearn.category'
            },
            count: { $sum: 1 },
            levels: { $addToSet: '$skillsToLearn.level' }
          }
        },
        { $sort: { count: -1 } },
        { $limit: limit },
        {
          $project: {
            _id: 0,
            name: '$_id.name',
            category: '$_id.category',
            count: 1,
            levels: 1,
            reason: 'Popular among similar teachers'
          }
        }
      ]);

      recommendations = complementarySkills;

    } else if (type === 'teach') {
      // Recommend skills to teach based on user's learning skills and market demand
      const userLearningSkills = req.user.skillsToLearn.map(skill => skill.name.toLowerCase());
      const userTeachingSkills = req.user.skillsToTeach.map(skill => skill.name.toLowerCase());

      // Find skills in high demand (many people want to learn, few teach)
      const demandAnalysis = await User.aggregate([
        { $match: { isActive: true } },
        {
          $project: {
            learningSkills: '$skillsToLearn',
            teachingSkills: '$skillsToTeach'
          }
        },
        {
          $facet: {
            learning: [
              { $unwind: '$learningSkills' },
              {
                $group: {
                  _id: '$learningSkills.name',
                  learners: { $sum: 1 }
                }
              }
            ],
            teaching: [
              { $unwind: '$teachingSkills' },
              {
                $group: {
                  _id: '$teachingSkills.name',
                  teachers: { $sum: 1 }
                }
              }
            ]
          }
        }
      ]);

      // Calculate demand ratio and filter by user's learning skills
      const learningMap = new Map();
      const teachingMap = new Map();

      demandAnalysis[0].learning.forEach(item => {
        learningMap.set(item._id.toLowerCase(), item.learners);
      });

      demandAnalysis[0].teaching.forEach(item => {
        teachingMap.set(item._id.toLowerCase(), item.teachers);
      });

      const highDemandSkills = userLearningSkills
        .map(skill => {
          const learners = learningMap.get(skill) || 0;
          const teachers = teachingMap.get(skill) || 1;
          const demandRatio = learners / teachers;

          return {
            name: skill,
            learners,
            teachers,
            demandRatio,
            reason: `High demand: ${learners} learners, ${teachers} teachers`
          };
        })
        .filter(skill => !userTeachingSkills.includes(skill.name))
        .sort((a, b) => b.demandRatio - a.demandRatio)
        .slice(0, limit);

      recommendations = highDemandSkills;
    }

    res.json({
      recommendations,
      type,
      userId: req.user._id
    });

  } catch (error) {
    console.error('Get skill recommendations error:', error);
    res.status(500).json({
      message: 'Server error getting recommendations',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// @route   GET /api/skills/trending
// @desc    Get trending skills (most sessions in last 30 days)
// @access  Public
router.get('/trending', [
  query('days').optional().isInt({ min: 1, max: 90 }).toInt(),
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

    const { days = 30, limit = 15 } = req.query;

    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const trendingSkills = await Session.aggregate([
      {
        $match: {
          status: 'completed',
          createdAt: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            name: '$skill.name',
            category: '$skill.category'
          },
          sessionCount: { $sum: 1 },
          levels: { $addToSet: '$skill.level' },
          avgRating: {
            $avg: {
              $avg: [
                '$feedback.mentorFeedback.rating',
                '$feedback.learnerFeedback.rating'
              ]
            }
          }
        }
      },
      { $sort: { sessionCount: -1 } },
      { $limit: limit },
      {
        $project: {
          _id: 0,
          name: '$_id.name',
          category: '$_id.category',
          sessionCount: 1,
          levels: 1,
          avgRating: { $round: ['$avgRating', 2] }
        }
      }
    ]);

    res.json({
      trending: trendingSkills,
      period: `${days} days`,
      startDate,
      endDate: new Date()
    });

  } catch (error) {
    console.error('Get trending skills error:', error);
    res.status(500).json({
      message: 'Server error getting trending skills',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;
