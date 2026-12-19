const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');

// Load env vars
dotenv.config();

const app = express();
app.set('trust proxy', 1);

// Middleware
app.use(express.json());
const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'https://help.octacrestcorporate.org',
  'https://help-od4c.onrender.com',
  ...(process.env.ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean)
]);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin']
}));

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginEmbedderPolicy: false
}));
app.use(morgan('dev'));
app.use(cookieParser());

// Express 5 compatibility workaround for sanitization middlewares
app.use((req, res, next) => {
  if (req.query) {
    Object.defineProperty(req, 'query', {
      value: { ...req.query },
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
  next();
});

// Data sanitization against NoSQL query injection
app.use(mongoSanitize());

// Rate limiting (100 req per 10 min)
const limiter = rateLimit({
  windowMs: 10 * 60 * 1000, 
  max: 100,
  message: 'Too many requests from this IP, please try again after 10 minutes'
});
app.use('/api', limiter);

// Serve static directory for uploads
const path = require('path');
app.use('/uploads', (req, res, next) => {
  res.set('Content-Disposition', 'inline');
  res.removeHeader('X-Frame-Options');
  res.removeHeader('Content-Security-Policy');
  next();
}, express.static(path.join(__dirname, 'uploads')));

// Database connection is a startup prerequisite; never fall back to a local database in production.
async function startServer() {
  try {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not configured');
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must be configured with at least 32 characters');
    }
    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected successfully');

    const PORT = Number(process.env.PORT) || 5000;
    app.listen(PORT, () => {
      console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
    });
  } catch (err) {
    console.error('Startup failed:', err.message);
    process.exit(1);
  }
}

const errorHandler = require('./middleware/error');

// Routes
app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1/users', require('./routes/users'));
app.use('/api/v1/attendance', require('./routes/attendance'));
app.use('/api/v1/leaves', require('./routes/leaves'));
app.use('/api/v1/documents', require('./routes/documents'));
app.use('/api/v1/projects', require('./routes/projects'));
app.use('/api/v1/timesheets', require('./routes/timesheets'));
app.use('/api/v1/onboarding', require('./routes/onboarding'));
app.use('/api/v1/performance', require('./routes/performance'));
app.use('/api/v1/payroll', require('./routes/payroll'));
app.use('/api/v1/helpdesk', require('./routes/helpdesk'));
app.use('/api/v1/assets', require('./routes/assets'));
app.use('/api/v1/learning', require('./routes/learning'));
app.use('/api/v1/dashboard', require('./routes/dashboard'));
app.use('/api/v1/announcements', require('./routes/announcements'));
app.use('/api/v1/events', require('./routes/events'));
app.use('/api/v1/holidays', require('./routes/holidays'));
app.use('/api/v1/regularization', require('./routes/regularization'));

// Basic health check
app.get('/', (req, res) => {
  res.send('HEMS API is running... v2 (CORS Debug)');
});

// Global error handler
app.use(errorHandler);

startServer();
