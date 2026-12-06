let token = "";

async function login() {
  const email = document.getElementById("email").value;
  const password = document.getElementById("password").value;

  const response = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });

  const data = await response.json();
  document.getElementById("loginMessage").textContent = data.message;

  if (response.ok) {
    token = data.token;
  }
}

async function loadProducts() {
  const search = document.getElementById("search").value;
  const response = await fetch("/api/products?search=" + encodeURIComponent(search));
  const products = await response.json();

  const area = document.getElementById("products");
  area.innerHTML = "";

  products.forEach(product => {
    const item = document.createElement("div");
    item.className = "product";

    const title = document.createElement("strong");
    title.textContent = product.product_name;

    const details = document.createElement("p");
    details.textContent = "Price: ₹" + product.price + " | Stock: " + product.stock;

    const addButton = document.createElement("button");
    addButton.textContent = "Add to Cart";
    addButton.onclick = () => addToCart(product.product_id);

    item.append(title, details, addButton);
    area.appendChild(item);
  });
}

async function addToCart(productId) {
  if (!token) {
    alert("Please log in first.");
    return;
  }

  const response = await fetch("/api/cart", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token
    },
    body: JSON.stringify({ productId, quantity: 1 })
  });

  const data = await response.json();
  alert(data.message);
}

async function loadCart() {
  if (!token) {
    alert("Please log in first.");
    return;
  }

  const response = await fetch("/api/cart", {
    headers: { "Authorization": "Bearer " + token }
  });
  const items = await response.json();

  const area = document.getElementById("cart");
  area.innerHTML = "";
  let total = 0;

  items.forEach(item => {
    total += Number(item.item_total);
    const row = document.createElement("p");
    row.textContent = item.product_name + " × " + item.quantity +
      " = ₹" + Number(item.item_total).toFixed(2);
    area.appendChild(row);
  });

  const totalLine = document.createElement("strong");
  totalLine.textContent = "Total: ₹" + total.toFixed(2);
  area.appendChild(totalLine);
}

async function placeOrder() {
  if (!token) {
    alert("Please log in first.");
    return;
  }

  const response = await fetch("/api/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token
    },
    body: JSON.stringify({ paymentMethod: "Cash on Delivery" })
  });

  const data = await response.json();
  document.getElementById("orderMessage").textContent = data.message;
  if (response.ok) loadCart();
}

loadProducts();
