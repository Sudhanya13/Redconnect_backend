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
    const donorId =
      typeof req.query.donorId === "string" ? req.query.donorId.trim() : "";
    const cursor = donationRequests
      .find(donorId ? { donorId } : {})
      .sort({ createdAt: -1 });
    const result = await cursor.toArray();

    res.send(result);
  } catch (err) {
    console.error("Failed to fetch donation requests:", err);
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});

app.post("/create", async (req, res) => {
  const body = req.body ?? {};
  const requiredFields = [
    "patientName",
    "bloodGroup",
    "requiredBy",
    "hospital",
    "contactNumber",
    "state",
    "district",
    "subdistrict",
    "donorId",
    "donorName",
  ];
  const request = Object.fromEntries(
    requiredFields.map((field) => [
      field,
      typeof body[field] === "string" ? body[field].trim() : "",
    ]),
  );
  const unitsNeeded = Number(body.unitsNeeded);

  if (requiredFields.some((field) => !request[field])) {
    return res.status(400).json({ message: "Please provide all required fields." });
  }
  if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1) {
    return res.status(400).json({ message: "Units needed must be a positive whole number." });
  }
  if (Number.isNaN(Date.parse(request.requiredBy))) {
    return res.status(400).json({ message: "Please provide a valid required-by date." });
  }

  const donationRequest = {
    ...request,
    unitsNeeded,
    details: typeof body.details === "string" ? body.details.trim() : "",
    status: "pending",
    createdAt: new Date(),
  };

  try {
    const result = await donationRequests.insertOne(donationRequest);
    return res.status(201).json({ ...donationRequest, _id: result.insertedId });
  } catch (err) {
    console.error("Failed to create donation request:", err);
    return res.status(500).json({ message: "Failed to create donation request." });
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
