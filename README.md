# 🎓 Skill Barter Platform - P2P Real-Time Learning Exchange

A comprehensive peer-to-peer learning platform where users can exchange skills through real-time video sessions, powered by a fair token-based economy and intelligent matching system.

## 🌟 Features

### Core Features
- **🔄 Skill Exchange System**: Trade your expertise for new knowledge
- **🎥 Real-Time Video Sessions**: WebRTC-powered video calling with screen sharing
- **💬 Live Chat**: Real-time messaging during sessions via Socket.IO
- **🪙 Token Economy**: Fair credit system for skill exchanges
- **🤖 Smart Matching**: AI-powered recommendation engine
- **⭐ Rating & Reviews**: Community-driven quality assurance
- **📱 Responsive Design**: Beautiful UI that works on all devices

### Technical Highlights
- **MERN Stack**: MongoDB, Express.js, React, Node.js
- **Real-Time Communication**: Socket.IO + WebRTC
- **Authentication**: JWT-based secure authentication
- **Modern UI**: Material-UI with custom theming
- **TypeScript**: Full type safety across the stack
- **Scalable Architecture**: Modular and maintainable code structure

## 🚀 Getting Started

### Prerequisites
- Node.js (v16 or higher)
- MongoDB (v5 or higher)
- npm or yarn

### Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd skill_barter
   ```

2. **Install dependencies**
   ```bash
   # Install server dependencies
   npm install
   
   # Install client dependencies
   cd client
   npm install
   cd ..
   ```

3. **Set up environment variables**
   Create a `.env` file in the root directory:
   ```env
   NODE_ENV=development
   PORT=5000
   CLIENT_URL=http://localhost:3000

   # MongoDB
   MONGODB_URI=mongodb://localhost:27017/skillbarter

   # JWT
   JWT_SECRET=your-super-secret-jwt-key-here
   JWT_EXPIRE=7d

   # Optional: Cloudinary for file uploads
   CLOUDINARY_CLOUD_NAME=your-cloudinary-name
   CLOUDINARY_API_KEY=your-api-key
   CLOUDINARY_API_SECRET=your-api-secret

   # Optional: Email configuration
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_EMAIL=your-email@gmail.com
   SMTP_PASSWORD=your-app-password
   ```

4. **Start MongoDB**
   ```bash
   # Using MongoDB service
   sudo systemctl start mongod
   
   # Or using Docker
   docker run -d -p 27017:27017 --name mongodb mongo:latest
   ```

5. **Run the application**
   ```bash
   # Development mode (runs both server and client)
   npm run dev
   
   # Or run separately
   npm run server  # Backend on port 5000
   npm run client  # Frontend on port 3000
   ```

6. **Access the application**
   - Frontend: http://localhost:3000
   - Backend API: http://localhost:5000/api
   - Health Check: http://localhost:5000/api/health

## 📁 Project Structure

```
skill_barter/
├── server/                 # Backend application
│   ├── models/            # MongoDB models
│   ├── routes/            # API routes
│   ├── middleware/        # Custom middleware
│   ├── socket/            # Socket.IO handlers
│   └── server.js          # Entry point
├── client/                # Frontend React application
│   ├── src/
│   │   ├── components/    # Reusable UI components
│   │   ├── pages/         # Page components
│   │   ├── contexts/      # React contexts
│   │   ├── hooks/         # Custom hooks
│   │   ├── services/      # API services
│   │   └── types/         # TypeScript type definitions
│   └── public/
├── package.json           # Root package.json
└── README.md
```

## 🔧 API Endpoints

### Authentication
- `POST /api/auth/register` - User registration
- `POST /api/auth/login` - User login
- `GET /api/auth/me` - Get current user
- `PUT /api/auth/profile` - Update profile

### Users
- `GET /api/users/search` - Search users
- `GET /api/users/recommendations` - Get user recommendations
- `GET /api/users/:id/profile` - Get user profile
- `GET /api/users/me/dashboard` - Get dashboard data

### Sessions
- `POST /api/sessions/request` - Request a session
- `PUT /api/sessions/:id/respond` - Accept/reject session
- `GET /api/sessions/my` - Get user's sessions
- `PUT /api/sessions/:id/cancel` - Cancel session
- `POST /api/sessions/:id/feedback` - Submit feedback

### Tokens
- `GET /api/tokens/transactions` - Get transaction history
- `GET /api/tokens/balance` - Get token balance
- `GET /api/tokens/pricing` - Get pricing info
- `GET /api/tokens/leaderboard` - Get leaderboard

### Skills
- `GET /api/skills/categories` - Get skill categories
- `GET /api/skills/popular` - Get popular skills
- `GET /api/skills/search` - Search skills
- `GET /api/skills/trending` - Get trending skills

## 🎯 Key Features Deep Dive

### Token Economy
- **Starting Bonus**: 50 tokens for new users
- **Fair Pricing**: Dynamic pricing based on skill level and mentor rating
- **Earning System**: Mentors earn 80% of session cost
- **Bonus Rewards**: Feedback bonuses, streak rewards, referral bonuses

### Real-Time Features
- **Video Calling**: WebRTC peer-to-peer connections
- **Screen Sharing**: Share your screen during sessions
- **Live Chat**: Real-time messaging with typing indicators
- **Presence System**: See who's online
- **Session Management**: Start/end sessions with automatic tracking

### Matching Algorithm
- **Skill Compatibility**: Matches based on teaching/learning skills
- **Location Proximity**: Bonus for same country/city
- **Rating Similarity**: Matches users with similar ratings
- **Language Preferences**: Common language bonus
- **Availability Overlap**: Time zone and schedule matching

## 🛠️ Development

### Available Scripts

```bash
# Root level
npm run dev          # Run both server and client in development
npm run server       # Run only the backend server
npm run client       # Run only the frontend client
npm run build        # Build the client for production
npm run install-deps # Install all dependencies

# Client level (cd client)
npm start           # Start development server
npm run build       # Build for production
npm test            # Run tests
```

### Database Models

1. **User Model**: User profiles, skills, preferences, statistics
2. **Session Model**: Learning sessions with chat, feedback, resources
3. **TokenTransaction Model**: Token transaction history and metadata

### Socket.IO Events

- **Connection Events**: user:online, user:offline
- **Session Events**: session:join, session:start, session:end
- **Chat Events**: chat:message, chat:typing
- **WebRTC Events**: webrtc:offer, webrtc:answer, webrtc:ice-candidate
- **Screen Share Events**: screen:share-start, screen:share-stop

## 🚀 Production Deployment

### Environment Setup
1. Set `NODE_ENV=production`
2. Configure production MongoDB URI
3. Set up HTTPS for WebRTC
4. Configure TURN servers for WebRTC
5. Set up proper CORS origins
6. Configure email service for notifications

### Build and Deploy
```bash
# Build the client
cd client && npm run build

# The built files will be in client/build/
# Serve them with your preferred method (nginx, Apache, etc.)

# Start the production server
npm start
```

### Security Considerations
- Use strong JWT secrets
- Enable MongoDB authentication
- Set up rate limiting
- Configure HTTPS
- Validate all inputs
- Sanitize user data
- Set up proper CORS policies

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- **Socket.IO** for real-time communication
- **WebRTC** for peer-to-peer video calling
- **Material-UI** for beautiful React components
- **MongoDB** for flexible data storage
- **React Hook Form** for form management
- **Yup** for validation schemas

## 📞 Support

For support, email support@skillbarter.com or join our Slack channel.

## 🗺️ Roadmap

- [ ] Mobile app (React Native)
- [ ] Group sessions support
- [ ] File sharing during sessions
- [ ] Advanced analytics dashboard
- [ ] Integration with calendar apps
- [ ] Multi-language support
- [ ] Gamification features
- [ ] Certification system

---

**Built with ❤️ for the learning community**
