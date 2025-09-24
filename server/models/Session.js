const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  description: {
    type: String,
    required: true,
    maxlength: 1000
  },
  mentor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  learner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  skill: {
    name: {
      type: String,
      required: true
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
    }
  },
  scheduledTime: {
    type: Date,
    required: true
  },
  duration: {
    type: Number, // in minutes
    required: true,
    min: 30,
    max: 180,
    default: 60
  },
  tokenCost: {
    type: Number,
    required: true,
    min: 1
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled', 'no-show'],
    default: 'pending'
  },
  meetingRoom: {
    roomId: {
      type: String,
      unique: true,
      sparse: true
    },
    password: String,
    createdAt: Date
  },
  chat: [{
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    message: {
      type: String,
      required: true,
      maxlength: 1000
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    messageType: {
      type: String,
      enum: ['text', 'file', 'system'],
      default: 'text'
    }
  }],
  actualStartTime: Date,
  actualEndTime: Date,
  actualDuration: Number, // in minutes
  feedback: {
    mentorFeedback: {
      rating: {
        type: Number,
        min: 1,
        max: 5
      },
      comment: {
        type: String,
        maxlength: 500
      },
      skills: [{
        name: String,
        improvement: {
          type: String,
          enum: ['Excellent', 'Good', 'Average', 'Needs Work']
        }
      }],
      submittedAt: Date
    },
    learnerFeedback: {
      rating: {
        type: Number,
        min: 1,
        max: 5
      },
      comment: {
        type: String,
        maxlength: 500
      },
      teachingQuality: {
        type: Number,
        min: 1,
        max: 5
      },
      patience: {
        type: Number,
        min: 1,
        max: 5
      },
      knowledge: {
        type: Number,
        min: 1,
        max: 5
      },
      submittedAt: Date
    }
  },
  resources: [{
    name: {
      type: String,
      required: true
    },
    url: String,
    fileType: {
      type: String,
      enum: ['document', 'video', 'image', 'code', 'link']
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    uploadedAt: {
      type: Date,
      default: Date.now
    }
  }],
  notes: {
    mentorNotes: {
      type: String,
      maxlength: 2000
    },
    learnerNotes: {
      type: String,
      maxlength: 2000
    },
    sharedNotes: {
      type: String,
      maxlength: 2000
    }
  },
  reminders: {
    mentorReminded: {
      type: Boolean,
      default: false
    },
    learnerReminded: {
      type: Boolean,
      default: false
    },
    reminderSentAt: Date
  },
  cancellation: {
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    reason: String,
    cancelledAt: Date,
    refundIssued: {
      type: Boolean,
      default: false
    }
  },
  rescheduling: [{
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    oldTime: Date,
    newTime: Date,
    reason: String,
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected'],
      default: 'pending'
    },
    requestedAt: {
      type: Date,
      default: Date.now
    },
    respondedAt: Date
  }]
}, {
  timestamps: true
});

// Indexes for efficient queries
sessionSchema.index({ mentor: 1, scheduledTime: 1 });
sessionSchema.index({ learner: 1, scheduledTime: 1 });
sessionSchema.index({ status: 1, scheduledTime: 1 });
sessionSchema.index({ 'skill.name': 1 });
sessionSchema.index({ 'skill.category': 1 });
sessionSchema.index({ 'meetingRoom.roomId': 1 });

// Virtual for session participants
sessionSchema.virtual('participants').get(function() {
  return [this.mentor, this.learner];
});

// Virtual for total feedback score
sessionSchema.virtual('averageRating').get(function() {
  const mentorRating = this.feedback.mentorFeedback?.rating || 0;
  const learnerRating = this.feedback.learnerFeedback?.rating || 0;
  
  if (mentorRating && learnerRating) {
    return (mentorRating + learnerRating) / 2;
  } else if (mentorRating || learnerRating) {
    return mentorRating || learnerRating;
  }
  return 0;
});

// Check if session can be started
sessionSchema.methods.canStart = function() {
  const now = new Date();
  const scheduledTime = new Date(this.scheduledTime);
  const timeDiff = scheduledTime.getTime() - now.getTime();
  const minutesDiff = timeDiff / (1000 * 60);
  
  // Can start 15 minutes before scheduled time
  return minutesDiff <= 15 && this.status === 'confirmed';
};

// Check if session is overdue
sessionSchema.methods.isOverdue = function() {
  const now = new Date();
  const scheduledTime = new Date(this.scheduledTime);
  const timeDiff = now.getTime() - scheduledTime.getTime();
  const minutesDiff = timeDiff / (1000 * 60);
  
  // Consider overdue if 30 minutes past scheduled time and not started
  return minutesDiff > 30 && this.status === 'confirmed';
};

// Generate meeting room details
sessionSchema.methods.generateMeetingRoom = function() {
  const roomId = `session-${this._id}-${Date.now()}`;
  const password = Math.random().toString(36).substring(2, 10);
  
  this.meetingRoom = {
    roomId,
    password,
    createdAt: new Date()
  };
  
  return this.save();
};

// Add chat message
sessionSchema.methods.addChatMessage = function(senderId, message, messageType = 'text') {
  this.chat.push({
    sender: senderId,
    message,
    messageType,
    timestamp: new Date()
  });
  
  return this.save();
};

// Calculate refund amount based on cancellation timing
sessionSchema.methods.calculateRefund = function() {
  const now = new Date();
  const scheduledTime = new Date(this.scheduledTime);
  const hoursUntilSession = (scheduledTime.getTime() - now.getTime()) / (1000 * 60 * 60);
  
  if (hoursUntilSession >= 24) {
    return this.tokenCost; // Full refund
  } else if (hoursUntilSession >= 4) {
    return Math.floor(this.tokenCost * 0.5); // 50% refund
  } else {
    return 0; // No refund
  }
};

// Mark session as completed and calculate actual duration
sessionSchema.methods.complete = function() {
  this.status = 'completed';
  this.actualEndTime = new Date();
  
  if (this.actualStartTime) {
    this.actualDuration = Math.round(
      (this.actualEndTime.getTime() - this.actualStartTime.getTime()) / (1000 * 60)
    );
  }
  
  return this.save();
};

// Pre-save middleware to validate scheduling
sessionSchema.pre('save', function(next) {
  // Ensure scheduled time is in the future (for new sessions)
  if (this.isNew && new Date(this.scheduledTime) <= new Date()) {
    return next(new Error('Session cannot be scheduled in the past'));
  }
  
  // Ensure mentor and learner are different
  if (this.mentor.toString() === this.learner.toString()) {
    return next(new Error('Mentor and learner cannot be the same person'));
  }
  
  next();
});

module.exports = mongoose.model('Session', sessionSchema);
