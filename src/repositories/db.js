import fs from 'fs/promises';
import path from 'path';

const DB_FILE = path.join(process.cwd(), 'db.json');

// In-memory cache of the database
let dbState = {
  vendors: {},      // Map of capability -> rule (strategy, vendors list)
  metrics: {},      // Map of vendorName_capability -> metrics
  routingLogs: []   // Array of routing logs
};

let isLoaded = false;
let writeQueue = Promise.resolve();

// Seed data
const defaultSeed = {
  vendors: {
    "PAN_VERIFICATION": {
      "capability": "PAN_VERIFICATION",
      "strategy": "weighted",
      "vendors": [
        {
          "name": "VendorA",
          "weight": 70,
          "costPerRequest": 1.5,
          "timeoutMs": 2000,
          "rateLimitPerMinute": 100,
          "priority": 1,
          "supportedFeatures": ["name_match", "aadhaar_mask"],
          "isActive": true
        },
        {
          "name": "VendorB",
          "weight": 30,
          "costPerRequest": 1.2,
          "timeoutMs": 3000,
          "rateLimitPerMinute": 50,
          "priority": 2,
          "supportedFeatures": ["name_match"],
          "isActive": true
        },
        {
          "name": "VendorC",
          "weight": 0,
          "costPerRequest": 2.0,
          "timeoutMs": 1500,
          "rateLimitPerMinute": 200,
          "priority": 3,
          "supportedFeatures": ["name_match", "aadhaar_mask", "realtime_ocr"],
          "isActive": true
        }
      ]
    }
  },
  metrics: {},
  routingLogs: []
};

/**
 * Loads the database state from file, or creates and seeds it if missing.
 */
async function load() {
  if (isLoaded) return dbState;

  try {
    const data = await fs.readFile(DB_FILE, 'utf-8');
    dbState = JSON.parse(data);
    isLoaded = true;
  } catch (error) {
    if (error.code === 'ENOENT') {
      // Initialize with seed data
      dbState = JSON.parse(JSON.stringify(defaultSeed));
      await saveImmediate();
      isLoaded = true;
    } else {
      console.error('Failed to read database file, running on empty in-memory state:', error);
      isLoaded = true; // Run in memory to prevent crash
    }
  }
  return dbState;
}

/**
 * Writes the database state to db.json immediately.
 */
async function saveImmediate() {
  try {
    const tempFile = `${DB_FILE}.tmp`;
    await fs.writeFile(tempFile, JSON.stringify(dbState, null, 2), 'utf-8');
    await fs.rename(tempFile, DB_FILE);
  } catch (error) {
    console.error('Failed to write to database file:', error);
  }
}

/**
 * Queues write operations sequentially to prevent corruption from concurrent file system calls.
 */
function save() {
  writeQueue = writeQueue.then(() => saveImmediate());
  return writeQueue;
}

export const db = {
  /**
   * Get the current state (ensures db is loaded)
   */
  async get() {
    await load();
    return dbState;
  },

  /**
   * Commit changes to the store and trigger async save
   */
  async commit() {
    await save();
  },

  /**
   * Fully clear/reset the database (for testing)
   */
  async reset() {
    dbState = JSON.parse(JSON.stringify(defaultSeed));
    await saveImmediate();
  }
};
