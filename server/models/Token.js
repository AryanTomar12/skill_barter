const mongoose = require('mongoose');

const tokenTransactionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  type: {
    type: String,
    required: true,
    enum: [
      'earned_teaching',      // Tokens earned from teaching a session
      'spent_learning',       // Tokens spent on learning a session
      'bonus_signup',         // Welcome bonus for new users
      'bonus_referral',       // Bonus for referring new users
      'bonus_feedback',       // Bonus for providing feedback
      'bonus_streak',         // Bonus for consecutive sessions
      'refund_cancellation',  // Refund due to session cancellation
      'penalty_noshow',       // Penalty for not showing up
      'admin_adjustment',     // Manual adjustment by admin
      'reward_achievement'    // Reward for achieving milestones
    ]
  },
  amount: {
    type: Number,
    required: true
  },
  balanceAfter: {
    type: Number,
    required: true
  },
  description: {
    type: String,
    required: true,
    maxlength: 200
  },
  relatedSession: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session'
  },
  relatedUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User' // For referrals, etc.
  },
  metadata: {
    sessionTitle: String,
    skillName: String,
    partnerUsername: String,
    achievementName: String,
    streakCount: Number
  }
}, {
  timestamps: true
});

// Indexes for efficient queries
tokenTransactionSchema.index({ user: 1, createdAt: -1 });
tokenTransactionSchema.index({ type: 1, createdAt: -1 });
tokenTransactionSchema.index({ relatedSession: 1 });

// Static methods for common operations
tokenTransactionSchema.statics.recordEarning = async function(userId, amount, sessionId, description, metadata = {}) {
  const User = mongoose.model('User');
  const user = await User.findById(userId);
  
  if (!user) throw new Error('User not found');
  
  user.tokens += amount;
  await user.save();
  
  return this.create({
    user: userId,
    type: 'earned_teaching',
    amount: amount,
    balanceAfter: user.tokens,
    description,
    relatedSession: sessionId,
    metadata
  });
};

tokenTransactionSchema.statics.recordSpending = async function(userId, amount, sessionId, description, metadata = {}) {
  const User = mongoose.model('User');
  const user = await User.findById(userId);
  
  if (!user) throw new Error('User not found');
  if (user.tokens < amount) throw new Error('Insufficient tokens');
  
  user.tokens -= amount;
  await user.save();
  
  return this.create({
    user: userId,
    type: 'spent_learning',
    amount: -amount,
    balanceAfter: user.tokens,
    description,
    relatedSession: sessionId,
    metadata
  });
};

tokenTransactionSchema.statics.recordBonus = async function(userId, type, amount, description, metadata = {}) {
  const User = mongoose.model('User');
  const user = await User.findById(userId);
  
  if (!user) throw new Error('User not found');
  
  user.tokens += amount;
  await user.save();
  
  return this.create({
    user: userId,
    type,
    amount: amount,
    balanceAfter: user.tokens,
    description,
    metadata
  });
};

tokenTransactionSchema.statics.recordRefund = async function(userId, amount, sessionId, description, metadata = {}) {
  const User = mongoose.model('User');
  const user = await User.findById(userId);
  
  if (!user) throw new Error('User not found');
  
  user.tokens += amount;
  await user.save();
  
  return this.create({
    user: userId,
    type: 'refund_cancellation',
    amount: amount,
    balanceAfter: user.tokens,
    description,
    relatedSession: sessionId,
    metadata
  });
};

tokenTransactionSchema.statics.recordPenalty = async function(userId, amount, sessionId, description, metadata = {}) {
  const User = mongoose.model('User');
  const user = await User.findById(userId);
  
  if (!user) throw new Error('User not found');
  
  // Don't let balance go negative
  const deduction = Math.min(amount, user.tokens);
  user.tokens -= deduction;
  await user.save();
  
  return this.create({
    user: userId,
    type: 'penalty_noshow',
    amount: -deduction,
    balanceAfter: user.tokens,
    description,
    relatedSession: sessionId,
    metadata
  });
};

// Instance method to get transaction summary
tokenTransactionSchema.methods.getSummary = function() {
  const isPositive = this.amount > 0;
  const absAmount = Math.abs(this.amount);
  
  return {
    _id: this._id,
    type: this.type,
    amount: this.amount,
    absAmount,
    isPositive,
    description: this.description,
    createdAt: this.createdAt,
    balanceAfter: this.balanceAfter,
    metadata: this.metadata
  };
};

const TokenTransaction = mongoose.model('TokenTransaction', tokenTransactionSchema);

// Token pricing and reward configuration
const TokenConfig = {
  // Base costs for sessions (can be modified by duration, skill level, etc.)
  baseCosts: {
    'Beginner': 2,
    'Intermediate': 3,
    'Advanced': 4,
    'Expert': 5
  },
  
  // Bonuses
  bonuses: {
    signup: 50,
    referral: 20,
    feedback: 1,
    streak: {
      5: 5,   // 5 sessions streak = 5 bonus tokens
      10: 15, // 10 sessions streak = 15 bonus tokens
      20: 30  // 20 sessions streak = 30 bonus tokens
    }
  },
  
  // Penalties
  penalties: {
    noShow: 5,
    lateCancel: 2 // Cancelling less than 4 hours before
  },
  
  // Calculate session cost based on various factors
  calculateSessionCost: function(skill, duration = 60, mentorRating = 0) {
    let baseCost = this.baseCosts[skill.level] || 3;
    
    // Adjust for duration (base is 60 minutes)
    const durationMultiplier = duration / 60;
    baseCost *= durationMultiplier;
    
    // Adjust for mentor rating (high-rated mentors can charge more)
    if (mentorRating >= 4.5) {
      baseCost *= 1.3;
    } else if (mentorRating >= 4.0) {
      baseCost *= 1.2;
    } else if (mentorRating >= 3.5) {
      baseCost *= 1.1;
    }
    
    // Round to nearest integer, minimum 1 token
    return Math.max(1, Math.round(baseCost));
  },
  
  // Calculate earnings for mentor (slightly less than cost to create token sink)
  calculateMentorEarnings: function(sessionCost) {
    return Math.max(1, Math.floor(sessionCost * 0.8));
  }
};

module.exports = {
  TokenTransaction,
  TokenConfig
};
