const express = require('express');
const { body, validationResult } = require('express-validator');
const Chat = require('../models/Chat');
const User = require('../models/User');
const { auth } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/chat/conversations
// @desc    Get all chat conversations for the authenticated user
// @access  Private
router.get('/conversations', auth, async (req, res) => {
  try {
    const chats = await Chat.find({
      participants: req.user._id,
      isActive: true
    })
    .populate('participants', 'username firstName lastName avatar')
    .populate('messages.sender', 'username firstName lastName avatar')
    .sort({ lastMessage: -1 });

    const chatSummaries = chats.map(chat => chat.getChatSummary(req.user._id));

    res.json({
      success: true,
      conversations: chatSummaries
    });
  } catch (error) {
    console.error('Error fetching conversations:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching conversations'
    });
  }
});

// @route   GET /api/chat/:chatId
// @desc    Get chat messages for a specific conversation
// @access  Private
router.get('/:chatId', auth, async (req, res) => {
  try {
    const { chatId } = req.params;
    const { page = 1, limit = 50 } = req.query;

    const chat = await Chat.findOne({
      _id: chatId,
      participants: req.user._id,
      isActive: true
    })
    .populate('participants', 'username firstName lastName avatar')
    .populate('messages.sender', 'username firstName lastName avatar');

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    // Mark messages as read
    await chat.markAsRead(req.user._id);

    // Paginate messages
    const skip = (page - 1) * limit;
    const messages = chat.messages
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(skip, skip + parseInt(limit))
      .reverse(); // Show oldest first

    res.json({
      success: true,
      chat: {
        _id: chat._id,
        participants: chat.participants,
        messages,
        totalMessages: chat.messages.length,
        hasMore: chat.messages.length > skip + parseInt(limit)
      }
    });
  } catch (error) {
    console.error('Error fetching chat:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching chat'
    });
  }
});

// @route   POST /api/chat/start
// @desc    Start a new chat conversation with another user
// @access  Private
router.post('/start', auth, [
  body('otherUserId')
    .notEmpty()
    .withMessage('Other user ID is required')
    .isMongoId()
    .withMessage('Invalid user ID format')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { otherUserId } = req.body;

    // Check if other user exists
    const otherUser = await User.findById(otherUserId);
    if (!otherUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Check if chat already exists
    let chat = await Chat.findOne({
      participants: { $all: [req.user._id, otherUserId] },
      isActive: true
    });

    if (!chat) {
      // Create new chat
      chat = new Chat({
        participants: [req.user._id, otherUserId],
        messages: [],
        unreadCount: new Map()
      });
      await chat.save();
    }

    // Populate participants
    await chat.populate('participants', 'username firstName lastName avatar');

    res.json({
      success: true,
      chat: {
        _id: chat._id,
        participants: chat.participants,
        messages: [],
        totalMessages: 0,
        hasMore: false
      }
    });
  } catch (error) {
    console.error('Error starting chat:', error);
    res.status(500).json({
      success: false,
      message: 'Server error starting chat'
    });
  }
});

// @route   POST /api/chat/:chatId/message
// @desc    Send a message in a chat conversation
// @access  Private
router.post('/:chatId/message', auth, [
  body('content')
    .notEmpty()
    .withMessage('Message content is required')
    .trim()
    .isLength({ min: 1, max: 1000 })
    .withMessage('Message must be between 1 and 1000 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { chatId } = req.params;
    const { content, messageType = 'text' } = req.body;

    const chat = await Chat.findOne({
      _id: chatId,
      participants: req.user._id,
      isActive: true
    });

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    // Add message to chat
    await chat.addMessage(req.user._id, content, messageType);

    // Populate the sender field using the correct Mongoose syntax
    await chat.populate(`messages.${chat.messages.length - 1}.sender`, 'username firstName lastName avatar');
    const populatedMessage = chat.messages[chat.messages.length - 1];

    res.json({
      success: true,
      message: populatedMessage
    });
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({
      success: false,
      message: 'Server error sending message'
    });
  }
});

// @route   PUT /api/chat/:chatId/read
// @desc    Mark all messages in a chat as read
// @access  Private
router.put('/:chatId/read', auth, async (req, res) => {
  try {
    const { chatId } = req.params;

    const chat = await Chat.findOne({
      _id: chatId,
      participants: req.user._id,
      isActive: true
    });

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    await chat.markAsRead(req.user._id);

    res.json({
      success: true,
      message: 'Messages marked as read'
    });
  } catch (error) {
    console.error('Error marking messages as read:', error);
    res.status(500).json({
      success: false,
      message: 'Server error marking messages as read'
    });
  }
});

// @route   DELETE /api/chat/:chatId
// @desc    Delete a chat conversation (soft delete)
// @access  Private
router.delete('/:chatId', auth, async (req, res) => {
  try {
    const { chatId } = req.params;

    const chat = await Chat.findOne({
      _id: chatId,
      participants: req.user._id,
      isActive: true
    });

    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    // Soft delete - mark as inactive
    chat.isActive = false;
    await chat.save();

    res.json({
      success: true,
      message: 'Chat deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting chat:', error);
    res.status(500).json({
      success: false,
      message: 'Server error deleting chat'
    });
  }
});

module.exports = router;
