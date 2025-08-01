require('dotenv').config();
const cors = require('cors');
const express = require('express');
const mysql = require('mysql2/promise');

const app = express();
const PORT = process.env.PORT || 2000;

// Serve static files from the 'public' directory
app.use(cors());
app.use(express.static('public'));

// --- SCLWebPortal Database Connection Pool (Single Database) ---
// Single connection pool for both customer data and uploaded data
const sclWebPortalPool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: 'SCLWebPortal',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Initialize customer_data table if it doesn't exist
async function initializeCustomerTable() {
  try {
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS customer_data (
        id INT AUTO_INCREMENT PRIMARY KEY,
        CUSTOMER_NUMBER VARCHAR(50) NOT NULL,
        CUSTOMER_NAME VARCHAR(255) NOT NULL,
        TERRITORY_CODE VARCHAR(50),
        T_ZONE VARCHAR(50),
        ZONE VARCHAR(50),
        STATE VARCHAR(100),
        REGION VARCHAR(100),
        DISTIRCT VARCHAR(100),
        TALUKA VARCHAR(100),
        CITY VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_customer_number (CUSTOMER_NUMBER),
        INDEX idx_customer_name (CUSTOMER_NAME),
        INDEX idx_state (STATE),
        INDEX idx_city (CITY)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `;
    
    await sclWebPortalPool.query(createTableSQL);
    console.log('Customer data table initialized successfully');
  } catch (error) {
    console.error('Failed to initialize customer data table:', error);
  }
}

// Initialize the table on startup
initializeCustomerTable();

/**
 * API Endpoint to get customer details by Customer Number (SAP ID).
 * Example: GET /api/customer/12345
 */
app.get('/api/customer/:sapId', async (req, res) => {
  const { sapId } = req.params;

  if (!sapId) {
    return res.status(400).json({ error: 'Customer Number (SAP ID) is required.' });
  }

  try {
    // Use SCLWebPortal database for customer data
    const sqlQuery = 'SELECT * FROM customer_data WHERE `CUSTOMER_NUMBER` = ?';

    // Execute the query using the pool. The `?` is a placeholder to prevent
    // SQL injection attacks. The `sapId` is safely inserted here.
    const [rows] = await sclWebPortalPool.query(sqlQuery, [sapId]);

    // Check if we found a customer
    if (rows && rows.length > 0) {
      const customerData = rows[0];

      // Map the database fields to a clean JSON response object
      const result = {
        customer_number: customerData.CUSTOMER_NUMBER,
        customer_name: customerData.CUSTOMER_NAME,
        territory_code: customerData.TERRITORY_CODE,
        t_zone: customerData.T_ZONE,
        zone: customerData.ZONE,
        state: customerData.STATE,
        region: customerData.REGION,
        district: customerData.DISTIRCT, // Note: your schema has a typo 'DISTIRCT'
        taluka: customerData.TALUKA,
        city: customerData.CITY,
      };

      res.json(result);
    } else {
      res
        .status(404)
        .json({ message: 'Customer not found for the given Customer Number.' });
    }
  } catch (error) {
    console.error('Database query failed:', error);
    res.status(500).json({ error: 'Failed to fetch data from the database.' });
  }
});

/**
 * Dynamic API Endpoint to search for customers by various fields.
 * This single endpoint replaces multiple specific endpoints like /api/customers-by-state.
 *
 * @param {string} field - The database column to search by. Must be one of the allowed fields.
 * @param {string} value - The value to search for in the specified column.
 *
 * @example
 * // Search for customers in a specific state
 * GET /api/customers/search?field=STATE&value=Maharashtra
 *
 * @example
 * // Search for customers in a specific city
 * GET /api/customers/search?field=CITY&value=Pune
 *
 * @example
 * // Search for customers by region
 * GET /api/customers/search?field=REGION&value=West
 */
app.get('/api/customers/search', async (req, res) => {
  const { field, value } = req.query;

  // Whitelist of allowed columns to prevent SQL injection on column names
  const allowedFields = [
    'CUSTOMER_NAME',
    'TALUKA',
    'T_ZONE',
    'ZONE',
    'REGION',
    'DISTIRCT',
    'CITY',
    'TERRITORY_CODE',
    'STATE',
  ];

  if (!field || !value) {
    return res.status(400).json({ error: 'Both "field" and "value" query parameters are required.' });
  }

  if (!allowedFields.includes(field)) {
    return res.status(400).json({ error: `Invalid search field. Allowed fields are: ${allowedFields.join(', ')}` });
  }

  try {
    // Use SCLWebPortal database for customer search
    const sqlQuery = `SELECT CUSTOMER_NUMBER, CUSTOMER_NAME, TALUKA, T_ZONE, ZONE, REGION, DISTIRCT, CITY, TERRITORY_CODE, STATE FROM customer_data WHERE \`${field}\` = ? ORDER BY CUSTOMER_NAME ASC`;

    const [rows] = await sclWebPortalPool.query(sqlQuery, [value]);
    res.json(rows);
  } catch (error) {
    console.error(`Database query for customers by ${field} failed:`, error);
    res.status(500).json({ error: 'Failed to fetch customer data.' });
  }
});

/**
 * API Endpoint to get all uploaded elements, attributes, and uom details for a customer
 * Example: GET /api/customer/12345/uploaded-data
 */
app.get('/api/customer/:customerNumber/uploaded-data', async (req, res) => {
  const { customerNumber } = req.params;

  if (!customerNumber) {
    return res.status(400).json({ error: 'Customer Number is required.' });
  }

  try {
    // First, let's check what columns exist in the uploaded_data table
    const [columns] = await sclWebPortalPool.query('DESCRIBE uploaded_data');
    console.log('Available columns in uploaded_data:', columns.map(col => col.Field));
    
    // Find the customer number column (it might be named differently)
    const customerColumn = columns.find(col => 
      col.Field.toLowerCase().includes('customer') || 
      col.Field.toLowerCase().includes('sap') ||
      col.Field.toLowerCase().includes('number')
    );
    
    if (!customerColumn) {
      return res.status(500).json({ 
        error: 'No customer number column found in uploaded_data table',
        available_columns: columns.map(col => col.Field)
      });
    }
    
    console.log('Using customer column:', customerColumn.Field);
    
    // Use the correct column name for customer number
    const sqlQuery = `SELECT element, attribute, uom FROM uploaded_data WHERE \`${customerColumn.Field}\` = ?`;
    console.log('Executing query:', sqlQuery, 'with customer number:', customerNumber);
    
    const [rows] = await sclWebPortalPool.query(sqlQuery, [customerNumber]);
    console.log('Query result:', rows);
    
    res.json({
      customer_number: customerNumber,
      customer_column_used: customerColumn.Field,
      uploaded_data: rows
    });
  } catch (error) {
    console.error('Detailed error:', error);
    console.error('Error message:', error.message);
    console.error('Error code:', error.code);
    res.status(500).json({ 
      error: 'Failed to fetch uploaded data from the database.',
      details: error.message,
      code: error.code
    });
  }
});

// Test database connection and list tables
app.get('/api/test-db', async (req, res) => {
  try {
    // Test connection
    const connection = await sclWebPortalPool.getConnection();
    console.log('Database connection successful');
    
    // List all tables
    const [tables] = await connection.query('SHOW TABLES');
    console.log('Available tables:', tables);
    
    // Check if uploaded_data table exists
    const [uploadedDataExists] = await connection.query("SHOW TABLES LIKE 'uploaded_data'");
    console.log('uploaded_data table exists:', uploadedDataExists.length > 0);
    
    // If table exists, show its structure
    if (uploadedDataExists.length > 0) {
      const [columns] = await connection.query('DESCRIBE uploaded_data');
      console.log('uploaded_data table structure:', columns);
    }
    
    connection.release();
    
    res.json({
      status: 'Database connection successful',
      tables: tables.map(t => Object.values(t)[0]),
      uploaded_data_exists: uploadedDataExists.length > 0,
      uploaded_data_structure: uploadedDataExists.length > 0 ? await sclWebPortalPool.query('DESCRIBE uploaded_data').then(([cols]) => cols) : null
    });
  } catch (error) {
    console.error('Database test failed:', error);
    res.status(500).json({ 
      error: 'Database test failed',
      details: error.message,
      code: error.code
    });
  }
});

// A simple root route to check if the server is running
app.get('/', (req, res) => {
  res.send('Server is running. Use /api/customer/:sapId to fetch customer data from MySQL.');
});

app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});