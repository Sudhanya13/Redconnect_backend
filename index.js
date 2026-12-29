import "dotenv/config";
import express from "express";
import cors from "cors";
import { MongoClient } from "mongodb";

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB connection
const client = new MongoClient(
  `mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-cah1g60-shard-00-00.efgcz4b.mongodb.net:27017,ac-cah1g60-shard-00-01.efgcz4b.mongodb.net:27017,ac-cah1g60-shard-00-02.efgcz4b.mongodb.net:27017/?ssl=true&replicaSet=atlas-1q6ruv-shard-0&authSource=admin`,
);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("Successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.error(err);
    throw err;
  }
}

const connectedclient = await connectToMongoDB();

// Database
const database = connectedclient.db("Redconnect");

// Collections
const users = database.collection("user");
const donationRequests = database.collection("DonationRequests");

// Basic GET route
app.get("/", (req, res) => {
  res.send("RedConnect server is running");
});

// GET all users
app.get("/users", async (req, res) => {
  try {
    const cursor = users.find({});
    const result = await cursor.toArray();

    res.send(result);
  } catch (err) {
    res.status(500).send({ message: "Failed to fetch users" });
  }
});

// get all donation-requests api

app.get("/donationRequests", async (req, res) => {
  try {
    const cursor = donationRequests.find({});
    const result = await cursor.toArray();

    res.send(result);
  } catch (err) {
    res.status(500).send({ message: "Failed to fetch users" });
  }
});
// get the latest 3 requests api
app.get("/donationRequests/latest", async (req, res) => {
  try {
    const result = await donationRequests
      .find({})
      .sort({ createdAt: -1 })
      .limit(3)
      .toArray();

    res.send(result);
  } catch (err) {
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});
// Start server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
