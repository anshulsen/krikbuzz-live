import express from "express";
import cors from "cors";
import helmet from "helmet";

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());

// Health Check
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
  });
});

// Start Server
app.listen(PORT, () => {
  console.log(`🏏 Krikbuzz API running on port ${PORT}`);
});