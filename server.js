require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10
});

function createToken(user) {
  return jwt.sign(
    { userId: user.user_id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );
}

function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Please log in first." });
  }

  try {
    req.user = jwt.verify(header.split(" ")[1], process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired login token." });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  next();
}

// Register a new customer
app.post("/api/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email and password are required." });
    }

    const [existing] = await pool.query("SELECT user_id FROM Users WHERE email = ?", [email]);
    if (existing.length > 0) {
      return res.status(409).json({ message: "Email is already registered." });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      "INSERT INTO Users (name, email, password_hash) VALUES (?, ?, ?)",
      [name, email, passwordHash]
    );

    res.status(201).json({ message: "Registration successful.", userId: result.insertId });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error during registration." });
  }
});

// Login
app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const [rows] = await pool.query("SELECT * FROM Users WHERE email = ?", [email]);

    if (rows.length === 0 || !(await bcrypt.compare(password, rows[0].password_hash))) {
      return res.status(401).json({ message: "Incorrect email or password." });
    }

    const user = rows[0];
    res.json({
      message: "Login successful.",
      token: createToken(user),
      name: user.name,
      role: user.role
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error during login." });
  }
});

// Display and search products
app.get("/api/products", async (req, res) => {
  try {
    const search = `%${req.query.search || ""}%`;
    const [rows] = await pool.query(
      `SELECT product_id, product_name, description, price, stock
       FROM Products WHERE product_name LIKE ? ORDER BY product_name`,
      [search]
    );
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not fetch products." });
  }
});

// Add a product to the logged-in customer's cart
app.post("/api/cart", authenticate, async (req, res) => {
  try {
    const productId = Number(req.body.productId);
    const quantity = Number(req.body.quantity);

    if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ message: "Enter a valid product and quantity." });
    }

    const [products] = await pool.query(
      "SELECT stock FROM Products WHERE product_id = ?", [productId]
    );
    if (products.length === 0) return res.status(404).json({ message: "Product not found." });
    if (products[0].stock < quantity) {
      return res.status(400).json({ message: "Not enough stock available." });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [carts] = await connection.query(
        "SELECT cart_id FROM Cart WHERE user_id = ?", [req.user.userId]
      );
      let cartId;

      if (carts.length === 0) {
        const [newCart] = await connection.query(
          "INSERT INTO Cart (user_id) VALUES (?)", [req.user.userId]
        );
        cartId = newCart.insertId;
      } else {
        cartId = carts[0].cart_id;
      }

      await connection.query(
        `INSERT INTO Cart_Items (cart_id, product_id, quantity)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`,
        [cartId, productId, quantity]
      );
      await connection.commit();
      res.status(201).json({ message: "Product added to cart." });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not add product to cart." });
  }
});

// View the logged-in customer's cart
app.get("/api/cart", authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.product_id, p.product_name, p.price, ci.quantity,
              (p.price * ci.quantity) AS item_total
       FROM Cart c
       JOIN Cart_Items ci ON c.cart_id = ci.cart_id
       JOIN Products p ON ci.product_id = p.product_id
       WHERE c.user_id = ?`,
      [req.user.userId]
    );
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not fetch cart." });
  }
});

// Place an order using the cart; payment is recorded as Pending (no gateway)
app.post("/api/orders", authenticate, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [cartRows] = await connection.query(
      `SELECT ci.product_id, ci.quantity, p.price, p.stock
       FROM Cart c
       JOIN Cart_Items ci ON c.cart_id = ci.cart_id
       JOIN Products p ON ci.product_id = p.product_id
       WHERE c.user_id = ? FOR UPDATE`,
      [req.user.userId]
    );

    if (cartRows.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: "Your cart is empty." });
    }

    let total = 0;
    for (const item of cartRows) {
      if (item.quantity > item.stock) {
        await connection.rollback();
        return res.status(400).json({ message: "Insufficient stock for one or more products." });
      }
      total += Number(item.price) * item.quantity;
    }

    const [order] = await connection.query(
      "INSERT INTO Orders (user_id, total_amount) VALUES (?, ?)",
      [req.user.userId, total]
    );

    for (const item of cartRows) {
      await connection.query(
        "INSERT INTO Order_Items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)",
        [order.insertId, item.product_id, item.quantity, item.price]
      );
      await connection.query(
        "UPDATE Products SET stock = stock - ? WHERE product_id = ?",
        [item.quantity, item.product_id]
      );
    }

    await connection.query(
      "INSERT INTO Payments (order_id, payment_method, payment_status) VALUES (?, ?, ?)",
      [order.insertId, req.body.paymentMethod || "Cash on Delivery", "Pending"]
    );

    const [cart] = await connection.query(
      "SELECT cart_id FROM Cart WHERE user_id = ?", [req.user.userId]
    );
    if (cart.length > 0) {
      await connection.query("DELETE FROM Cart_Items WHERE cart_id = ?", [cart[0].cart_id]);
    }

    await connection.commit();
    res.status(201).json({
      message: "Order placed. Payment status is Pending.",
      orderId: order.insertId,
      totalAmount: total
    });
  } catch (error) {
    await connection.rollback();
    console.error(error);
    res.status(500).json({ message: "Could not place order." });
  } finally {
    connection.release();
  }
});

// Customer order history
app.get("/api/orders", authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT order_id, order_date, total_amount, order_status FROM Orders WHERE user_id = ? ORDER BY order_date DESC",
      [req.user.userId]
    );
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not fetch orders." });
  }
});

// Admin: add a product
app.post("/api/admin/products", authenticate, adminOnly, async (req, res) => {
  try {
    const { categoryId, productName, description, price, stock } = req.body;
    if (!productName || Number(price) < 0 || Number(stock) < 0) {
      return res.status(400).json({ message: "Enter valid product details." });
    }

    const [result] = await pool.query(
      "INSERT INTO Products (category_id, product_name, description, price, stock) VALUES (?, ?, ?, ?, ?)",
      [categoryId || null, productName, description || "", price, stock]
    );
    res.status(201).json({ message: "Product added.", productId: result.insertId });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not add product." });
  }
});

// Admin: update stock
app.patch("/api/admin/products/:id/stock", authenticate, adminOnly, async (req, res) => {
  try {
    const stock = Number(req.body.stock);
    if (!Number.isInteger(stock) || stock < 0) {
      return res.status(400).json({ message: "Stock must be a non-negative whole number." });
    }

    const [result] = await pool.query(
      "UPDATE Products SET stock = ? WHERE product_id = ?",
      [stock, req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ message: "Product not found." });
    res.json({ message: "Stock updated." });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Could not update stock." });
  }
});

app.get("/api/health", (req, res) => {
  res.json({ message: "Online Shopping System API is running." });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
