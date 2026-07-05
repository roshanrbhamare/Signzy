import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import routes from './routes.js';
import { db } from './repositories/db.js';

const app = express();
const PORT = process.env.PORT || 3000;

// Configure Middleware
app.use(cors());
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Register Routing Middleware
app.use('/', routes);

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[UNHANDLED EXCEPTION]', err);
  res.status(500).json({
    status: 'ERROR',
    message: err.message || 'An unexpected server error occurred.'
  });
});

// Initialize database file and start server
async function bootstrap() {
  try {
    // Warm up the database and verify seeds exist/are created
    await db.get();
    console.log('[DATABASE] Loaded and seeded successfully.');
    
    app.listen(PORT, () => {
      console.log(`==================================================`);
      console.log(`  Intelligent Vendor Routing Platform running on`);
      console.log(`  http://localhost:${PORT}`);
      console.log(`==================================================`);
    });
  } catch (error) {
    console.error('Bootstrap failed to initialize database:', error);
    process.exit(1);
  }
}

bootstrap();
