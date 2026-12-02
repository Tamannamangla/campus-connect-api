import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { pool } from './db/pool.js';
import eventsRouter from './routes/events.js';
import usersRouter from './routes/users.js';
import authRouter from './routes/auth.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Fail fast in production if required settings are missing
if (process.env.NODE_ENV === 'production') {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    console.error(`Missing environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
}

// Behind hosting platform proxy (Render): trust first proxy so req.ip is the real visitor
app.set('trust proxy', 1);

// Allow only configured origins in production (comma-separated CORS_ORIGIN), or all if unset
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

// Rate limiting: allow at most 20 login attempts per 15 minutes
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts, try again later' },
});

app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : true }));
app.use(helmet());
app.use(express.json());
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    if (process.env.NODE_ENV === 'production') {
      console.log(
        JSON.stringify({
          time: new Date().toISOString(),
          method: req.method,
          url: req.originalUrl,
          status: res.statusCode,
          ms,
        })
      );
    } else if (process.env.NODE_ENV !== 'test') {
      console.log(`${new Date().toISOString()}  ${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
    }
  });
  next();
});

// Routes
app.get('/', (req, res) => {
  res.json({ message: 'CampusConnect API is running' });
});

// Liveness: process is up (does not touch the database)
app.get('/healthz', (req, res) => {
  res.json({ status: 'ok' });
});

// Readiness: process is up and database responds
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('Healthcheck DB error:', err.message);
    res.status(503).json({ status: 'error', error: 'Database unavailable' });
  }
});

// Apply rate limiter specifically to login
app.use('/auth/login', loginLimiter);
app.use('/auth', authRouter);
app.use('/events', eventsRouter);
app.use('/users', usersRouter);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.url}` });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err);
  let status = err.status || 500;
  let message = err.message;

  if (err.code === '23505') {
    status = 409;
    message = 'That record already exists';
  } else if (err.code === '23503') {
    status = 400;
    message = 'Referenced record does not exist';
  } else if (['22007', '22008', '22P02', '22003', '23514'].includes(err.code)) {
    status = 400;
    message = 'Invalid data';
  }
  if (status === 500) message = 'Something went wrong on the server';

  res.status(status).json({ error: message });
});

const server = app.listen(PORT, () => {
  console.log(`API running on port ${PORT}`);
});

// Graceful shutdown for Render / Docker SIGTERM
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down');
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
});
