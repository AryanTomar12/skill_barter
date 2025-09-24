const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const skillSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  category: {
    type: String,
    required: true,
    enum: ['Programming', 'Design', 'Marketing', 'Language', 'Music', 'Art', 'Business', 'Other']
  },
  level: {
    type: String,
    required: true,
    enum: ['Beginner', 'Intermediate', 'Advanced', 'Expert']
  },
  description: {
    type: String,
    maxlength: 500
  }
});

const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 3,
    maxlength: 30
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  firstName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 50
  },
  lastName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 50
  },
  role: {
    type: String,
    required: true,
    enum: ['learner', 'teacher', 'both'],
    default: 'both'
  },
  avatar: {
    type: String,
    default: null
  },
  bio: {
    type: String,
    maxlength: 1000,
    default: ''
  },
  skillsToTeach: [skillSchema],
  skillsToLearn: [skillSchema],
  tokens: {
    type: Number,
    default: 50, // Starting tokens for new users
    min: 0
  },
  rating: {
    average: {
      type: Number,
      default: 0,
      min: 0,
      max: 5
    },
    count: {
      type: Number,
      default: 0
    }
  },
  location: {
    country: String,
    city: String,
    timezone: String
  },
  availability: {
    days: [{
      type: String,
      enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    }],
    timeSlots: [{
      start: String, // Format: "09:00"
      end: String    // Format: "17:00"
    }]
  },
  preferences: {
    sessionDuration: {
      type: Number,
      default: 60, // minutes
      min: 30,
      max: 180
    },
    languages: [String],
    communicationStyle: {
      type: String,
      enum: ['Casual', 'Professional', 'Academic'],
      default: 'Casual'
    }
  },
  statistics: {
    sessionsCompleted: {
      type: Number,
      default: 0
    },
    sessionsTeaching: {
      type: Number,
      default: 0
    },
    sessionsLearning: {
      type: Number,
      default: 0
    },
    totalHoursTeaching: {
      type: Number,
      default: 0
    },
    totalHoursLearning: {
      type: Number,
      default: 0
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastActive: {
    type: Date,
    default: Date.now
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: String,
  passwordResetToken: String,
  passwordResetExpires: Date
}, {
  timestamps: true
});

// Index for search functionality
userSchema.index({ username: 1 });
userSchema.index({ email: 1 });
userSchema.index({ 'skillsToTeach.name': 1 });
userSchema.index({ 'skillsToLearn.name': 1 });
userSchema.index({ 'skillsToTeach.category': 1 });
userSchema.index({ 'skillsToLearn.category': 1 });
userSchema.index({ 'location.country': 1, 'location.city': 1 });

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

// Get user's full name
userSchema.virtual('fullName').get(function() {
  return `${this.firstName} ${this.lastName}`;
});

// Get user's teaching skills as simple array
userSchema.virtual('teachingSkillNames').get(function() {
  return this.skillsToTeach.map(skill => skill.name);
});

// Get user's learning skills as simple array
userSchema.virtual('learningSkillNames').get(function() {
  return this.skillsToLearn.map(skill => skill.name);
});

// Update last active timestamp
userSchema.methods.updateLastActive = function() {
  this.lastActive = new Date();
  return this.save();
};

// Check if user can afford a session
userSchema.methods.canAffordSession = function(cost) {
  return this.tokens >= cost;
};

// Deduct tokens
userSchema.methods.deductTokens = function(amount) {
  if (this.tokens >= amount) {
    this.tokens -= amount;
    return this.save();
  }
  throw new Error('Insufficient tokens');
};

// Add tokens
userSchema.methods.addTokens = function(amount) {
  this.tokens += amount;
  return this.save();
};

// Calculate compatibility score with another user
userSchema.methods.calculateCompatibility = function(otherUser) {
  let score = 0;
  let matches = 0;

  // Check skill matches
  (this.skillsToLearn || []).forEach(learnSkill => {
    (otherUser.skillsToTeach || []).forEach(teachSkill => {
      if (learnSkill.name.toLowerCase() === teachSkill.name.toLowerCase()) {
        score += 10;
        matches++;
      }
    });
  });

  // Check reverse skill matches
  (this.skillsToTeach || []).forEach(teachSkill => {
    (otherUser.skillsToLearn || []).forEach(learnSkill => {
      if (teachSkill.name.toLowerCase() === learnSkill.name.toLowerCase()) {
        score += 10;
        matches++;
      }
    });
  });

  // Bonus for location proximity
  if (this.location?.country && otherUser.location?.country && this.location.country === otherUser.location.country) {
    score += 5;
    if (this.location.city && otherUser.location.city && this.location.city === otherUser.location.city) {
      score += 5;
    }
  }

  // Bonus for similar rating
  if (this.rating?.average && otherUser.rating?.average) {
    const ratingDiff = Math.abs(this.rating.average - otherUser.rating.average);
    if (ratingDiff <= 1) {
      score += 3;
    }
  }

  // Bonus for common languages
  const commonLanguages = (this.preferences?.languages || []).filter(lang => 
    (otherUser.preferences?.languages || []).includes(lang)
  );
  score += commonLanguages.length * 2;

  return {
    score,
    matches,
    commonLanguages: commonLanguages.length
  };
};

module.exports = mongoose.model('User', userSchema);
