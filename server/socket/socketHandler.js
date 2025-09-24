const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Session = require('../models/Session');
const Chat = require('../models/Chat');

// Store active connections
const activeUsers = new Map(); // userId -> socketId
const activeRooms = new Map(); // roomId -> Set of socketIds

const socketHandler = (io) => {
  // Authentication middleware for socket connections
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      
      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret');
      const user = await User.findById(decoded.userId).select('-password');
      
      if (!user || !user.isActive) {
        return next(new Error('Authentication error: Invalid user'));
      }

      socket.userId = user._id.toString();
      socket.user = user;
      next();
    } catch (error) {
      console.error('Socket authentication error:', error);
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`User ${socket.user.username} connected: ${socket.id}`);
    
    // Store active user
    activeUsers.set(socket.userId, socket.id);
    
    // Update user's last active timestamp
    socket.user.updateLastActive();

    // Join user to their personal room for notifications
    socket.join(`user:${socket.userId}`);

    // Emit online status to friends/connections
    socket.broadcast.emit('user:online', {
      userId: socket.userId,
      username: socket.user.username
    });

    // Handle joining a session room
    socket.on('session:join', async (data) => {
      try {
        const { sessionId } = data;
        
        // Verify user is part of this session
        const session = await Session.findById(sessionId)
          .populate('mentor learner', 'username firstName lastName avatar');
        
        if (!session) {
          socket.emit('error', { message: 'Session not found' });
          return;
        }

        const isParticipant = session.mentor._id.toString() === socket.userId || 
                             session.learner._id.toString() === socket.userId;
        
        if (!isParticipant) {
          socket.emit('error', { message: 'Unauthorized access to session' });
          return;
        }

        const roomId = `session:${sessionId}`;
        socket.join(roomId);

        // Track active rooms
        if (!activeRooms.has(roomId)) {
          activeRooms.set(roomId, new Set());
        }
        activeRooms.get(roomId).add(socket.id);

        // Notify other participants
        socket.to(roomId).emit('session:user-joined', {
          userId: socket.userId,
          username: socket.user.username,
          sessionId
        });

        socket.emit('session:joined', {
          sessionId,
          participants: [
            {
              id: session.mentor._id,
              username: session.mentor.username,
              name: `${session.mentor.firstName} ${session.mentor.lastName}`,
              avatar: session.mentor.avatar,
              role: 'mentor'
            },
            {
              id: session.learner._id,
              username: session.learner.username,
              name: `${session.learner.firstName} ${session.learner.lastName}`,
              avatar: session.learner.avatar,
              role: 'learner'
            }
          ]
        });

      } catch (error) {
        console.error('Session join error:', error);
        socket.emit('error', { message: 'Failed to join session' });
      }
    });

    // Handle leaving a session room
    socket.on('session:leave', (data) => {
      const { sessionId } = data;
      const roomId = `session:${sessionId}`;
      
      socket.leave(roomId);
      
      // Remove from active rooms tracking
      if (activeRooms.has(roomId)) {
        activeRooms.get(roomId).delete(socket.id);
        if (activeRooms.get(roomId).size === 0) {
          activeRooms.delete(roomId);
        }
      }

      socket.to(roomId).emit('session:user-left', {
        userId: socket.userId,
        username: socket.user.username,
        sessionId
      });
    });

    // Handle chat messages
    socket.on('chat:message', async (data) => {
      try {
        const { sessionId, message, messageType = 'text' } = data;
        
        // Verify session access
        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', { message: 'Session not found' });
          return;
        }

        const isParticipant = session.mentor.toString() === socket.userId || 
                             session.learner.toString() === socket.userId;
        
        if (!isParticipant) {
          socket.emit('error', { message: 'Unauthorized' });
          return;
        }

        // Save message to database
        await session.addChatMessage(socket.userId, message, messageType);

        const messageData = {
          id: Date.now(), // Temporary ID
          sessionId,
          sender: {
            id: socket.userId,
            username: socket.user.username,
            name: `${socket.user.firstName} ${socket.user.lastName}`,
            avatar: socket.user.avatar
          },
          message,
          messageType,
          timestamp: new Date()
        };

        // Broadcast to session room
        io.to(`session:${sessionId}`).emit('chat:message', messageData);

      } catch (error) {
        console.error('Chat message error:', error);
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    // Handle typing indicators
    socket.on('chat:typing', (data) => {
      const { sessionId, isTyping } = data;
      socket.to(`session:${sessionId}`).emit('chat:typing', {
        userId: socket.userId,
        username: socket.user.username,
        isTyping
      });
    });

    // Handle WebRTC signaling for video calls
    socket.on('webrtc:offer', (data) => {
      const { sessionId, offer, targetUserId } = data;
      const targetSocketId = activeUsers.get(targetUserId);
      
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:offer', {
          sessionId,
          offer,
          fromUserId: socket.userId,
          fromUsername: socket.user.username
        });
      }
    });

    socket.on('webrtc:answer', (data) => {
      const { sessionId, answer, targetUserId } = data;
      const targetSocketId = activeUsers.get(targetUserId);
      
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:answer', {
          sessionId,
          answer,
          fromUserId: socket.userId
        });
      }
    });

    socket.on('webrtc:ice-candidate', (data) => {
      const { sessionId, candidate, targetUserId } = data;
      const targetSocketId = activeUsers.get(targetUserId);
      
      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:ice-candidate', {
          sessionId,
          candidate,
          fromUserId: socket.userId
        });
      }
    });

    // Handle screen sharing
    socket.on('screen:share-start', (data) => {
      const { sessionId } = data;
      socket.to(`session:${sessionId}`).emit('screen:share-start', {
        userId: socket.userId,
        username: socket.user.username
      });
    });

    socket.on('screen:share-stop', (data) => {
      const { sessionId } = data;
      socket.to(`session:${sessionId}`).emit('screen:share-stop', {
        userId: socket.userId,
        username: socket.user.username
      });
    });

    // Handle session status updates
    socket.on('session:start', async (data) => {
      try {
        const { sessionId } = data;
        
        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', { message: 'Session not found' });
          return;
        }

        // Only mentor can start the session
        if (session.mentor.toString() !== socket.userId) {
          socket.emit('error', { message: 'Only mentor can start the session' });
          return;
        }

        if (!session.canStart()) {
          socket.emit('error', { message: 'Session cannot be started yet' });
          return;
        }

        session.status = 'in-progress';
        session.actualStartTime = new Date();
        await session.save();

        // Notify all participants
        io.to(`session:${sessionId}`).emit('session:started', {
          sessionId,
          startTime: session.actualStartTime
        });

      } catch (error) {
        console.error('Session start error:', error);
        socket.emit('error', { message: 'Failed to start session' });
      }
    });

    socket.on('session:end', async (data) => {
      try {
        const { sessionId } = data;
        
        const session = await Session.findById(sessionId);
        if (!session) {
          socket.emit('error', { message: 'Session not found' });
          return;
        }

        const isParticipant = session.mentor.toString() === socket.userId || 
                             session.learner.toString() === socket.userId;
        
        if (!isParticipant) {
          socket.emit('error', { message: 'Unauthorized' });
          return;
        }

        await session.complete();

        // Notify all participants
        io.to(`session:${sessionId}`).emit('session:ended', {
          sessionId,
          endTime: session.actualEndTime,
          duration: session.actualDuration
        });

      } catch (error) {
        console.error('Session end error:', error);
        socket.emit('error', { message: 'Failed to end session' });
      }
    });

    // Handle notifications
    socket.on('notification:read', async (data) => {
      const { notificationId } = data;
      // Mark notification as read in database
      // This would be implemented with a Notification model
      socket.emit('notification:read', { notificationId });
    });

    // Chat functionality
    socket.on('chat:join', async (data) => {
      try {
        const { chatId } = data;
        
        // Verify user is part of this chat
        const chat = await Chat.findById(chatId);
        if (!chat || !chat.participants.includes(socket.userId)) {
          socket.emit('error', { message: 'Chat not found or unauthorized' });
          return;
        }

        // Join chat room
        const roomId = `chat:${chatId}`;
        socket.join(roomId);
        
        // Mark messages as read
        await chat.markAsRead(socket.userId);
        
        socket.emit('chat:joined', { chatId });
        
      } catch (error) {
        console.error('Chat join error:', error);
        socket.emit('error', { message: 'Failed to join chat' });
      }
    });

    socket.on('chat:message', async (data) => {
      try {
        const { chatId, content, messageType = 'text' } = data;
        
        // Verify user is part of this chat
        const chat = await Chat.findById(chatId);
        if (!chat || !chat.participants.includes(socket.userId)) {
          socket.emit('error', { message: 'Chat not found or unauthorized' });
          return;
        }

        // Add message to database
        await chat.addMessage(socket.userId, content, messageType);
        
        // Get the new message with populated sender
        const newMessage = chat.messages[chat.messages.length - 1];
        // Populate the sender field using the correct Mongoose syntax
        await chat.populate(`messages.${chat.messages.length - 1}.sender`, 'username firstName lastName avatar');
        const populatedMessage = chat.messages[chat.messages.length - 1];
        
        // Emit to all participants in the chat room
        const roomId = `chat:${chatId}`;
        io.to(roomId).emit('chat:new-message', {
          chatId,
          message: populatedMessage
        });
        
        // Emit to sender for confirmation
        socket.emit('chat:message-sent', {
          chatId,
          message: populatedMessage
        });
        
      } catch (error) {
        console.error('Chat message error:', error);
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    socket.on('chat:typing', (data) => {
      const { chatId, isTyping } = data;
      const roomId = `chat:${chatId}`;
      
      // Emit typing indicator to other participants
      socket.to(roomId).emit('chat:typing', {
        chatId,
        userId: socket.userId,
        username: socket.user.username,
        isTyping
      });
    });

    socket.on('chat:read', async (data) => {
      try {
        const { chatId } = data;
        
        // Mark messages as read
        const chat = await Chat.findById(chatId);
        if (chat && chat.participants.includes(socket.userId)) {
          await chat.markAsRead(socket.userId);
          
          // Notify other participants that messages were read
          const roomId = `chat:${chatId}`;
          socket.to(roomId).emit('chat:messages-read', {
            chatId,
            userId: socket.userId
          });
        }
      } catch (error) {
        console.error('Chat read error:', error);
      }
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      console.log(`User ${socket.user.username} disconnected: ${socket.id}`);
      
      // Remove from active users
      activeUsers.delete(socket.userId);
      
      // Remove from all active rooms
      activeRooms.forEach((socketIds, roomId) => {
        if (socketIds.has(socket.id)) {
          socketIds.delete(socket.id);
          if (socketIds.size === 0) {
            activeRooms.delete(roomId);
          }
          
          // Notify room participants
          socket.to(roomId).emit('user:disconnected', {
            userId: socket.userId,
            username: socket.user.username
          });
        }
      });

      // Emit offline status
      socket.broadcast.emit('user:offline', {
        userId: socket.userId,
        username: socket.user.username
      });
    });

    // Handle connection errors
    socket.on('error', (error) => {
      console.error('Socket error:', error);
    });
  });

  // Helper function to send notification to specific user
  const sendNotificationToUser = (userId, notification) => {
    const socketId = activeUsers.get(userId.toString());
    if (socketId) {
      io.to(socketId).emit('notification', notification);
    }
  };

  // Helper function to get online users
  const getOnlineUsers = () => {
    return Array.from(activeUsers.keys());
  };

  // Helper function to check if user is online
  const isUserOnline = (userId) => {
    return activeUsers.has(userId.toString());
  };

  return {
    sendNotificationToUser,
    getOnlineUsers,
    isUserOnline
  };
};

module.exports = socketHandler;
