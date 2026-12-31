import dns from "node:dns";
dns.setServers(["8.8.8.8", "8.8.4.4"]);
import "dotenv/config";
import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";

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

try {
  await database.createCollection("funds");
} catch (err) {
  if (err.code !== 48) {
    throw err;
  }
}

// Collections

const users = database.collection("user");
const donationRequests = database.collection("DonationRequests");
const funds = database.collection("funds");

async function requireDonor(req, res, next) {
  const email = req.get("X-Redconnect-User-Email");
  const name = req.get("X-Redconnect-User-Name");
  if (
    req.get("X-Redconnect-User-Role") !== "donor" ||
    typeof email !== "string" ||
    typeof name !== "string" ||
    !email.trim() ||
    !name.trim()
  ) {
    return res.status(401).send({ message: "Authentication is required." });
  }

  req.donor = { email: email.trim().toLowerCase(), name: name.trim() };
  try {
    const user = await users.findOne(
      { email: req.donor.email },
      { projection: { role: 1, status: 1 } },
    );
    if (
      !user ||
      (user.role && user.role !== "donor") ||
      user.status === "blocked"
    ) {
      return res
        .status(403)
        .send({ message: "An active donor account is required." });
    }
    return next();
  } catch (error) {
    console.error("Failed to validate donor account:", error);
    return res
      .status(500)
      .send({ message: "Unable to validate donor account." });
  }
}

function validDonationId(id) {
  return typeof id === "string" && /^[a-f\d]{24}$/i.test(id);
}

function pendingDonationFilter() {
  return {
    $or: [
      { donationStatus: "pending" },
      {
        status: "pending",
        $or: [{ donationStatus: { $exists: false } }, { donationStatus: null }],
      },
    ],
  };
}

function inProgressDonationFilter() {
  return {
    $or: [
      { donationStatus: "inprogress" },
      {
        status: "inprogress",
        $or: [{ donationStatus: { $exists: false } }, { donationStatus: null }],
      },
    ],
  };
}

function toPublicDonationRequest(request) {
  return {
    _id: request._id,
    recipientName:
      request.recipientName ??
      request.patientName ??
      request.patient_name ??
      request["patient-name"] ??
      "",
    recipientDistrict: request.recipientDistrict ?? request.district ?? "",
    recipientUpazila: request.recipientUpazila ?? request.subdistrict ?? "",
    recipientState: request.recipientState ?? request.state ?? "",
    hospitalName: request.hospitalName ?? request.hospital ?? "",
    fullAddress: request.fullAddress ?? request.location ?? "",
    bloodGroup:
      request.bloodGroup ??
      request.bloodgroup ??
      request.blood_group ??
      request["blood-group"] ??
      "",
    donationDate:
      request.donationDate ??
      request.requiredBy ??
      request.requiredDate ??
      request.createdAt ??
      request.created_at ??
      "",
    donationTime: request.donationTime ?? "",
    unitsNeeded: request.unitsNeeded ?? "",
    donationStatus: request.donationStatus ?? request.status ?? "pending",
    createdAt: request.createdAt ?? request.created_at ?? null,
  };
}

function getEditableDonationFields(body) {
  const fields = [
    "recipientName",
    "recipientDistrict",
    "recipientUpazila",
    "recipientState",
    "hospitalName",
    "fullAddress",
    "bloodGroup",
    "donationDate",
    "donationTime",
    "unitsNeeded",
    "contactNumber",
    "requestMessage",
  ];
  const updates = {};

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { updates, error: "Request details must be an object." };
  }
  if (Object.keys(body).some((field) => !fields.includes(field))) {
    return { updates, error: "Request details contain unsupported fields." };
  }

  for (const field of fields) {
    if (Object.hasOwn(body, field)) {
      updates[field] = body[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    return { updates, error: "Provide at least one request field to update." };
  }

  const textFields = [
    "recipientName",
    "recipientDistrict",
    "recipientUpazila",
    "recipientState",
    "hospitalName",
    "fullAddress",
    "bloodGroup",
    "donationDate",
    "donationTime",
    "contactNumber",
    "requestMessage",
  ];
  for (const field of textFields) {
    if (Object.hasOwn(updates, field)) {
      if (typeof updates[field] !== "string") {
        return { updates, error: `${field} must be text.` };
      }
      updates[field] = updates[field].trim();
    }
  }

  const maximumLengths = {
    recipientName: 120,
    recipientDistrict: 120,
    recipientUpazila: 120,
    recipientState: 120,
    hospitalName: 200,
    fullAddress: 500,
    contactNumber: 40,
    requestMessage: 4000,
  };
  for (const [field, maximum] of Object.entries(maximumLengths)) {
    if (Object.hasOwn(updates, field) && updates[field].length > maximum) {
      return {
        updates,
        error: `${field} must be ${maximum} characters or fewer.`,
      };
    }
  }

  for (const field of [
    "recipientName",
    "recipientDistrict",
    "recipientUpazila",
    "bloodGroup",
    "donationDate",
    "donationTime",
    "contactNumber",
  ]) {
    if (Object.hasOwn(updates, field) && !updates[field]) {
      return { updates, error: `${field} is required.` };
    }
  }

  if (
    Object.hasOwn(updates, "bloodGroup") &&
    !["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].includes(
      updates.bloodGroup,
    )
  ) {
    return { updates, error: "Please provide a valid blood group." };
  }
  if (
    Object.hasOwn(updates, "donationDate") &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(updates.donationDate) ||
      Number.isNaN(Date.parse(updates.donationDate)))
  ) {
    return { updates, error: "Please provide a valid donation date." };
  }
  if (
    Object.hasOwn(updates, "donationTime") &&
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(updates.donationTime)
  ) {
    return { updates, error: "Please provide a valid donation time." };
  }
  if (Object.hasOwn(updates, "unitsNeeded")) {
    const unitsNeeded = Number(updates.unitsNeeded);
    if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1) {
      return {
        updates,
        error: "Units needed must be a positive whole number.",
      };
    }
    updates.unitsNeeded = unitsNeeded;
  }

  return { updates, error: "" };
}

app.get("/admin/stats", async (req, res) => {
  try {
    const [totalDonors, totalFundingResult, totalRequests] = await Promise.all([
      users.countDocuments({
        $or: [{ role: "donor" }, { role: { $exists: false } }],
      }),
      funds
        .aggregate([
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ])
        .toArray(),
      donationRequests.countDocuments(),
    ]);

    res.send({
      totalDonors,
      totalFunding: Number(totalFundingResult[0]?.total ?? 0),
      totalRequests,
    });
  } catch (err) {
    console.error("Failed to fetch admin statistics:", err);
    res.status(500).send({ message: "Failed to fetch admin statistics" });
  }
});

app.get("/admin/users", async (req, res) => {
  try {
    const { status } = req.query;
    if (status && !["active", "blocked"].includes(status)) {
      return res.status(400).send({ message: "Invalid user status filter." });
    }

    const filter = status ? { status } : {};
    const result = await users
      .find(filter, {
        projection: {
          name: 1,
          email: 1,
          image: 1,
          bloodGroup: 1,
          role: 1,
          status: 1,
          district: 1,
          subdistrict: 1,
        },
      })
      .toArray();

    res.send(result);
  } catch (err) {
    console.error("Failed to fetch admin users:", err);
    res.status(500).send({ message: "Failed to fetch users" });
  }
});

app.patch("/admin/users/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body ?? {};

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid user ID" });
    }

    if (!["active", "blocked"].includes(status)) {
      return res.status(400).send({ message: "Invalid user status" });
    }

    const result = await users.updateOne(
      { _id: new ObjectId(id) },
      { $set: { status } },
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({ message: "User not found" });
    }

    res.send({ message: `User ${status} successfully` });
  } catch (err) {
    console.error("Failed to update user status:", err);
    res.status(500).send({ message: "Failed to update user status" });
  }
});

// Basic GET route
app.get("/", (req, res) => {
  res.send("RedConnect server is running");
});

// GET all users
app.get("/users", async (req, res) => {
  try {
    const { bloodGroup, state, district, subdistrict, search } = req.query;
    const bloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
    if (bloodGroup && !bloodGroups.includes(bloodGroup)) {
      return res.status(400).send({ message: "Invalid blood group filter." });
    }

    const filters = { status: { $ne: "blocked" } };
    for (const [field, value] of Object.entries({
      state,
      district,
      subdistrict,
    })) {
      if (value !== undefined) {
        if (typeof value !== "string" || !value.trim() || value.length > 120) {
          return res.status(400).send({ message: `Invalid ${field} filter.` });
        }
        filters[field] = value.trim();
      }
    }
    if (bloodGroup) filters.bloodGroup = bloodGroup;
    if (search !== undefined) {
      if (typeof search !== "string" || search.trim().length > 80) {
        return res.status(400).send({ message: "Invalid donor search term." });
      }
      if (search.trim()) {
        const escapedSearch = search
          .trim()
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filters.name = { $regex: escapedSearch, $options: "i" };
      }
    }

    const cursor = users.find(
      {
        ...filters,
        $or: [{ role: "donor" }, { role: { $exists: false } }],
      },
      {
        projection: {
          name: 1,
          email: 1,
          image: 1,
          bloodGroup: 1,
          role: 1,
          status: 1,
          state: 1,
          district: 1,
          subdistrict: 1,
        },
      },
    );
    const result = await cursor.toArray();

    res.send(result);
  } catch (err) {
    console.error("Failed to fetch users:", err);
    res.status(500).send({ message: "Failed to fetch users" });
  }
});

app.get("/funds", async (req, res) => {
  try {
    const paidFundsFilter = {
      $or: [{ paymentStatus: "paid" }, { paymentStatus: { $exists: false } }],
    };
    const [result, totalResult] = await Promise.all([
      funds
        .find(paidFundsFilter, {
          projection: {
            donorName: 1,
            donorEmail: 1,
            amount: 1,
            currency: 1,
            createdAt: 1,
            paymentStatus: 1,
          },
        })
        .sort({ createdAt: -1 })
        .toArray(),
      funds
        .aggregate([
          { $match: paidFundsFilter },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ])
        .toArray(),
    ]);

    res.send({
      funds: result,
      totalFunding: Number(totalResult[0]?.total ?? 0),
    });
  } catch (err) {
    console.error("Failed to fetch paid contributions:", err);
    res.status(500).send({ message: "Failed to fetch paid contributions." });
  }
});

// get all donation-requests api donor

app.get("/donationRequests/pending", async (req, res) => {
  try {
    const result = await donationRequests
      .find(pendingDonationFilter(), {
        projection: {
          recipientName: 1,
          patientName: 1,
          patient_name: 1,
          "patient-name": 1,
          recipientDistrict: 1,
          district: 1,
          recipientUpazila: 1,
          subdistrict: 1,
          recipientState: 1,
          state: 1,
          hospitalName: 1,
          hospital: 1,
          fullAddress: 1,
          location: 1,
          bloodGroup: 1,
          bloodgroup: 1,
          blood_group: 1,
          "blood-group": 1,
          donationDate: 1,
          requiredBy: 1,
          requiredDate: 1,
          created_at: 1,
          donationTime: 1,
          unitsNeeded: 1,
          donationStatus: 1,
          status: 1,
          createdAt: 1,
        },
      })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(result.map(toPublicDonationRequest));
  } catch (err) {
    console.error("Failed to fetch pending donation requests:", err);
    res
      .status(500)
      .send({ message: "Failed to fetch pending donation requests" });
  }
});

app.get("/donor/donationRequests", requireDonor, async (req, res) => {
  try {
    const cursor = donationRequests
      .find({ requesterEmail: req.donor.email })
      .sort({ createdAt: -1 });
    const result = await cursor.toArray();

    res.send(result);
  } catch (err) {
    console.error("Failed to fetch donation requests:", err);
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});

app.get("/donationRequests/latest", requireDonor, async (req, res) => {
  try {
    const result = await donationRequests
      .find({ requesterEmail: req.donor.email })
      .sort({ createdAt: -1 })
      .limit(3)
      .toArray();
    res.send(result);
  } catch (err) {
    console.error("Failed to fetch latest donation requests:", err);
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});

app.get("/donationRequests/:id", requireDonor, async (req, res) => {
  try {
    if (!validDonationId(req.params.id)) {
      return res.status(400).send({ message: "Invalid donation request ID." });
    }
    const request = await donationRequests.findOne({
      _id: new ObjectId(req.params.id),
    });
    if (!request) {
      return res.status(404).send({ message: "Donation request not found." });
    }
    res.send(request);
  } catch (err) {
    console.error("Failed to fetch donation request:", err);
    res.status(500).send({ message: "Failed to fetch donation request." });
  }
});

app.patch("/donationRequests/:id/donate", requireDonor, async (req, res) => {
  try {
    if (!validDonationId(req.params.id)) {
      return res.status(400).send({ message: "Invalid donation request ID." });
    }
    const requestId = new ObjectId(req.params.id);
    const request = await donationRequests.findOne({ _id: requestId });
    if (!request) {
      return res.status(404).send({ message: "Donation request not found." });
    }
    if (request.requesterEmail?.toLowerCase() === req.donor.email) {
      return res
        .status(403)
        .send({ message: "You cannot donate to your own request." });
    }

    const result = await donationRequests.updateOne(
      {
        _id: requestId,
        ...pendingDonationFilter(),
      },
      {
        $set: {
          donationStatus: "inprogress",
          donorName: req.donor.name,
          donorEmail: req.donor.email,
          acceptedAt: new Date(),
        },
        $unset: { status: "" },
      },
    );
    if (result.modifiedCount === 0) {
      return res.status(409).send({
        message: "This request is no longer pending and cannot be accepted.",
      });
    }
    res.send({ message: "Donation accepted successfully." });
  } catch (err) {
    console.error("Failed to accept donation request:", err);
    res.status(500).send({ message: "Failed to accept donation request." });
  }
});

app.patch(
  "/donor/donationRequests/:id/status",
  requireDonor,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body ?? {};
      if (!validDonationId(id)) {
        return res
          .status(400)
          .send({ message: "Invalid donation request ID." });
      }
      if (!["done", "canceled"].includes(status)) {
        return res
          .status(400)
          .send({ message: "Invalid donation request status." });
      }

      const result = await donationRequests.updateOne(
        {
          _id: new ObjectId(id),
          requesterEmail: req.donor.email,
          ...inProgressDonationFilter(),
        },
        {
          $set: { donationStatus: status, updatedAt: new Date() },
          $unset: { status: "" },
        },
      );
      if (result.matchedCount === 0) {
        const request = await donationRequests.findOne({
          _id: new ObjectId(id),
        });
        if (!request) {
          return res
            .status(404)
            .send({ message: "Donation request not found." });
        }
        if (request.requesterEmail?.toLowerCase() !== req.donor.email) {
          return res
            .status(403)
            .send({ message: "You do not own this donation request." });
        }
        return res
          .status(409)
          .send({ message: "Only in-progress requests can be updated." });
      }
      res.send({ message: `Donation request marked ${status}.` });
    } catch (err) {
      console.error("Failed to update donation request status:", err);
      res
        .status(500)
        .send({ message: "Failed to update donation request status." });
    }
  },
);

app.patch("/donor/donationRequests/:id", requireDonor, async (req, res) => {
  try {
    const { id } = req.params;
    if (!validDonationId(id)) {
      return res.status(400).send({ message: "Invalid donation request ID." });
    }
    const { updates, error } = getEditableDonationFields(req.body ?? {});
    if (error) {
      return res.status(400).send({ message: error });
    }

    const result = await donationRequests.updateOne(
      {
        _id: new ObjectId(id),
        requesterEmail: req.donor.email,
        ...pendingDonationFilter(),
      },
      { $set: { ...updates, updatedAt: new Date() } },
    );
    if (result.matchedCount === 0) {
      const request = await donationRequests.findOne({ _id: new ObjectId(id) });
      if (!request) {
        return res.status(404).send({ message: "Donation request not found." });
      }
      if (request.requesterEmail?.toLowerCase() !== req.donor.email) {
        return res
          .status(403)
          .send({ message: "You do not own this donation request." });
      }
      return res
        .status(409)
        .send({ message: "Only pending requests can be edited." });
    }
    res.send({ message: "Donation request updated successfully." });
  } catch (err) {
    console.error("Failed to edit donation request:", err);
    res.status(500).send({ message: "Failed to edit donation request." });
  }
});

app.delete("/donor/donationRequests/:id", requireDonor, async (req, res) => {
  try {
    const { id } = req.params;
    if (!validDonationId(id)) {
      return res.status(400).send({ message: "Invalid donation request ID." });
    }

    const result = await donationRequests.deleteOne({
      _id: new ObjectId(id),
      requesterEmail: req.donor.email,
      ...pendingDonationFilter(),
    });
    if (result.deletedCount === 0) {
      const request = await donationRequests.findOne({ _id: new ObjectId(id) });
      if (!request) {
        return res.status(404).send({ message: "Donation request not found." });
      }
      if (request.requesterEmail?.toLowerCase() !== req.donor.email) {
        return res
          .status(403)
          .send({ message: "You do not own this donation request." });
      }
      return res
        .status(409)
        .send({ message: "Only pending requests can be deleted." });
    }
    res.send({ message: "Donation request deleted successfully." });
  } catch (err) {
    console.error("Failed to delete donation request:", err);
    res.status(500).send({ message: "Failed to delete donation request." });
  }
});

app.post("/donor/create", requireDonor, async (req, res) => {
  try {
    const body = req.body ?? {};
    const getTrimmedString = (value) =>
      typeof value === "string" ? value.trim() : "";
    const requesterEmail = req.donor.email;
    const recipientName = getTrimmedString(body.recipientName);
    const recipientDistrict = getTrimmedString(body.recipientDistrict);
    const recipientUpazila = getTrimmedString(body.recipientUpazila);
    const bloodGroup = getTrimmedString(body.bloodGroup);
    const donationDate = getTrimmedString(body.donationDate);
    const donationTime = getTrimmedString(body.donationTime);
    const contactNumber = getTrimmedString(body.contactNumber);
    const unitsNeeded = Number(body.unitsNeeded);

    if (
      !requesterEmail ||
      !recipientName ||
      !recipientDistrict ||
      !recipientUpazila ||
      !bloodGroup ||
      !donationDate ||
      !donationTime ||
      !contactNumber
    ) {
      return res
        .status(400)
        .json({ message: "Please provide all required fields." });
    }
    if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1) {
      return res
        .status(400)
        .json({ message: "Units needed must be a positive whole number." });
    }
    if (Number.isNaN(Date.parse(donationDate))) {
      return res
        .status(400)
        .json({ message: "Please provide a valid donation date." });
    }
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(donationTime)) {
      return res
        .status(400)
        .json({ message: "Please provide a valid donation time." });
    }

    const user = await users.findOne({ email: requesterEmail });
    if (!user) {
      return res
        .status(404)
        .json({ message: "Requester account was not found." });
    }
    if (user.status === "blocked") {
      return res
        .status(403)
        .json({ message: "Blocked users cannot create donation requests." });
    }

    const donationRequest = {
      requesterName: req.donor.name || user.name || "",
      requesterEmail,
      recipientName,
      recipientDistrict,
      recipientUpazila,
      recipientState: getTrimmedString(body.recipientState),
      hospitalName: getTrimmedString(body.hospitalName),
      fullAddress: getTrimmedString(body.fullAddress),
      bloodGroup,
      donationDate,
      donationTime,
      unitsNeeded,
      contactNumber,
      requestMessage: getTrimmedString(body.requestMessage),
      donationStatus: "pending",
      donorName: "",
      donorEmail: "",
      createdAt: new Date(),
    };

    const result = await donationRequests.insertOne(donationRequest);
    return res.status(201).json({ ...donationRequest, _id: result.insertedId });
  } catch (err) {
    console.error("Failed to create donation request:", err);
    return res
      .status(500)
      .json({ message: "Failed to create donation request." });
  }
});

app.get("/admin/donationRequests", async (req, res) => {
  try {
    const result = await donationRequests
      .find({})
      .sort({ createdAt: -1 })
      .toArray();
    res.send(result);
  } catch (err) {
    console.error("Failed to fetch all donation requests:", err);
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});

app.get("/admin/donationRequests/latest", async (req, res) => {
  try {
    const result = await donationRequests
      .find({})
      .sort({ createdAt: -1 })
      .limit(3)
      .toArray();
    res.send(result);
  } catch (err) {
    console.error("Failed to fetch latest donation requests:", err);
    res.status(500).send({ message: "Failed to fetch donation requests" });
  }
});

app.patch("/volunteer/donationRequests/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body ?? {};
    if (!validDonationId(id)) {
      return res.status(400).send({ message: "Invalid donation request ID." });
    }
    if (!["pending", "inprogress", "done", "canceled"].includes(status)) {
      return res
        .status(400)
        .send({ message: "Invalid donation request status." });
    }

    const result = await donationRequests.updateOne(
      { _id: new ObjectId(id) },
      { $set: { donationStatus: status } },
    );
    if (result.matchedCount === 0) {
      return res.status(404).send({ message: "Donation request not found." });
    }
    res.send({ message: "Donation status updated successfully." });
  } catch (err) {
    console.error("Failed to update volunteer donation status:", err);
    res.status(500).send({ message: "Failed to update donation status." });
  }
});
// Start server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

export default app;
