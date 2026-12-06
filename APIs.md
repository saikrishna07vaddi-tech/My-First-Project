# API Documentation

Base URL while running locally: `http://localhost:3000`

| Method | Endpoint | Purpose | Login required |
|---|---|---|---|
| POST | `/api/register` | Register a customer | No |
| POST | `/api/login` | Login and receive token | No |
| GET | `/api/products` | List/search products | No |
| POST | `/api/cart` | Add item to cart | Yes |
| GET | `/api/cart` | View customer's cart | Yes |
| POST | `/api/orders` | Place order | Yes |
| GET | `/api/orders` | View order history | Yes |
| POST | `/api/admin/products` | Add a product | Admin |
| PATCH | `/api/admin/products/:id/stock` | Update stock | Admin |
| GET | `/api/health` | Check whether API is running | No |

For protected routes, send this HTTP header:

`Authorization: Bearer YOUR_LOGIN_TOKEN`

## Example request bodies

Register:
```json
{
  "name": "Demo Customer",
  "email": "customer@example.com",
  "password": "choose-a-password"
}
```

Login:
```json
{
  "email": "customer@example.com",
  "password": "choose-a-password"
}
```

Add to cart:
```json
{
  "productId": 1,
  "quantity": 1
}
```

Place order:
```json
{
  "paymentMethod": "Cash on Delivery"
}
```

## Scope note

These are APIs included in this academic prototype. The payment record is stored with status `Pending`; no real payment gateway or online money transfer is integrated.
