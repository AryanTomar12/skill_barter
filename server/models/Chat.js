const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  content: {
    type: String,
    required: true,
    trim: true,
    maxlength: 1000
  },
  messageType: {
    type: String,
    enum: ['text', 'image', 'file', 'link'],
    default: 'text'
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  read: {
    type: Boolean,
    default: false
  },
  readAt: {
    type: Date
  }
});

const chatSchema = new mongoose.Schema({
  participants: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  }],
  messages: [messageSchema],
  lastMessage: {
    type: Date,
    default: Date.now
  },
  unreadCount: {
    type: Map,
    of: Number,
    default: new Map()
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Index for efficient querying
chatSchema.index({ participants: 1 });
chatSchema.index({ lastMessage: -1 });
chatSchema.index({ 'participants': 1, 'lastMessage': -1 });

// Update timestamp on save
chatSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

// Method to add message to chat
chatSchema.methods.addMessage = function(senderId, content, messageType = 'text') {
  const message = {
    sender: senderId,
    content,
    messageType,
    timestamp: new Date()
  };
  
  this.messages.push(message);
  this.lastMessage = new Date();
  
  // Update unread count for other participants
  this.participants.forEach(participantId => {
    if (participantId.toString() !== senderId.toString()) {
      const currentCount = this.unreadCount.get(participantId.toString()) || 0;
      this.unreadCount.set(participantId.toString(), currentCount + 1);
    }
  });
  
  return this.save();
};

// Method to mark messages as read
chatSchema.methods.markAsRead = function(userId) {
  this.messages.forEach(message => {
    if (message.sender.toString() !== userId.toString() && !message.read) {
      message.read = true;
      message.readAt = new Date();
    }
  });
  
  // Reset unread count for this user
  this.unreadCount.set(userId.toString(), 0);
  
  return this.save();
};

// Method to get chat summary for user
chatSchema.methods.getChatSummary = function(userId) {
  const otherParticipant = this.participants.find(p => p.toString() !== userId.toString());
  const lastMessage = this.messages[this.messages.length - 1];
  const unreadCount = this.unreadCount.get(userId.toString()) || 0;
  
  return {
    chatId: this._id,
    otherParticipant,
    lastMessage: lastMessage ? {
      content: lastMessage.content,
      timestamp: lastMessage.timestamp,
      sender: lastMessage.sender
    } : null,
    unreadCount,
    lastMessageTime: this.lastMessage
  };
};

module.exports = mongoose.model('Chat', chatSchema);
