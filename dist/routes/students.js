"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const Student_1 = __importDefault(require("../models/Student"));
const auth_1 = require("../middleware/auth");
const upload_1 = require("../middleware/upload");
const router = express_1.default.Router();
const normalizePart = (p) => p === "Alumni" ? "Alumni" : Number(p);
const isValidPart = (v) => v === "Alumni" ||
    (Number.isInteger(v) && v >= 1 && v <= 5);
// ── Get all students ──
router.get("/", auth_1.adminMiddleware, async (req, res) => {
    try {
        const { search, part } = req.query;
        const query = {};
        if (part)
            query.part = normalizePart(part);
        if (part)
            query.part = Number(part);
        if (search) {
            const s = String(search).trim();
            query.$or = [
                { matricNumber: { $regex: s, $options: "i" } },
                { surname: { $regex: s, $options: "i" } },
                { firstName: { $regex: s, $options: "i" } },
            ];
        }
        const students = await Student_1.default.find(query).sort({ part: 1, surname: 1 });
        res.json(students);
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── Class stats — MUST be before /:id routes ──
router.get("/class/stats", auth_1.adminMiddleware, async (_req, res) => {
    try {
        const stats = await Student_1.default.aggregate([
            {
                $group: {
                    _id: "$part",
                    count: { $sum: 1 },
                    active: { $sum: { $cond: ["$isActive", 1, 0] } },
                },
            },
            { $sort: { _id: 1 } },
        ]);
        res.json(stats);
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── UPGRADE specific class — MUST be before /:id routes ──
router.patch("/class/upgrade", auth_1.adminMiddleware, async (req, res) => {
    try {
        const { fromPart, toPart } = req.body;
        const from = fromPart === "Alumni" ? "Alumni" : Number(fromPart);
        const to = toPart === "Alumni" ? "Alumni" : Number(toPart);
        const valid = (v) => v === "Alumni" || (Number.isInteger(v) && v >= 1 && v <= 5);
        if (!valid(from) || !valid(to)) {
            return res
                .status(400)
                .json({ message: "fromPart and toPart must be 1-5 or Alumni" });
        }
        if (from === "Alumni") {
            return res
                .status(400)
                .json({ message: "Alumni cannot be moved to another part" });
        }
        if (from === to) {
            return res
                .status(400)
                .json({ message: "fromPart and toPart must be different" });
        }
        const result = await Student_1.default.updateMany({ part: from }, { $set: { part: to } });
        const label = (v) => (v === "Alumni" ? "Alumni" : `Part ${v}`);
        res.json({
            message: `Moved ${result.modifiedCount} student(s) from ${label(from)} to ${label(to)}`,
            updated: result.modifiedCount,
        });
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── UPGRADE ALL classes — MUST be before /:id routes ──
router.patch("/class/upgrade-all", auth_1.adminMiddleware, async (req, res) => {
    try {
        const results = [];
        // Part 5 → Alumni first
        const grads = await Student_1.default.updateMany({ part: 5 }, { $set: { part: "Alumni" } });
        if (grads.modifiedCount > 0) {
            results.push(`Part 5 → Alumni: ${grads.modifiedCount} student(s)`);
        }
        // Then 4→5, 3→4, 2→3, 1→2
        for (let part = 4; part >= 1; part--) {
            const result = await Student_1.default.updateMany({ part }, { $set: { part: part + 1 } });
            if (result.modifiedCount > 0) {
                results.push(`Part ${part} → Part ${part + 1}: ${result.modifiedCount} student(s)`);
            }
        }
        res.json({ message: "All classes upgraded", details: results });
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── DELETE entire class — MUST be before /:id routes ──
router.delete("/class/:part", auth_1.adminMiddleware, async (req, res) => {
    try {
        const part = normalizePart(req.params.part);
        if (!isValidPart(part))
            return res.status(400).json({ message: "Invalid part (1–5 or Alumni)" });
        const result = await Student_1.default.deleteMany({ part });
        res.json({
            message: `Deleted ${result.deletedCount} student(s) from ${part === "Alumni" ? "Alumni" : `Part ${part}`}`,
            deleted: result.deletedCount,
        });
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── Bulk add students — MUST be before /:id routes ──
router.post("/bulk", auth_1.adminMiddleware, async (req, res) => {
    try {
        const { students } = req.body;
        if (!Array.isArray(students) || students.length === 0) {
            return res.status(400).json({ message: "No students provided" });
        }
        const results = { added: 0, skipped: 0, errors: [] };
        for (const s of students) {
            try {
                const matricNumber = String(s.matricNumber || "")
                    .toUpperCase()
                    .trim();
                const surname = String(s.surname || "").trim();
                const firstName = String(s.firstName || "").trim();
                const email = String(s.email || "")
                    .trim()
                    .toLowerCase();
                const part = normalizePart(s.part);
                if (!matricNumber || !surname || !firstName || !email || !isValidPart(part)) {
                    results.errors.push(`Skipped row — missing fields: ${matricNumber || "unknown"}`);
                    results.skipped++;
                    continue;
                }
                const existing = await Student_1.default.findOne({ matricNumber });
                if (existing) {
                    results.errors.push(`${matricNumber} already exists — skipped`);
                    results.skipped++;
                    continue;
                }
                await Student_1.default.create({ matricNumber, surname, firstName, email, part });
                results.added++;
            }
            catch (err) {
                results.errors.push(`Error: ${err.message}`);
                results.skipped++;
            }
        }
        res.status(201).json({
            message: `${results.added} student(s) added, ${results.skipped} skipped`,
            ...results,
        });
    }
    catch (err) {
        res.status(500).json({ message: err.message });
    }
});
// ── Add single student ──
router.post("/", auth_1.adminMiddleware, upload_1.imageUpload.single("photo"), async (req, res) => {
    try {
        const { matricNumber, surname, firstName, email, part } = req.body;
        const existing = await Student_1.default.findOne({
            matricNumber: matricNumber.toUpperCase().trim(),
        });
        if (existing)
            return res
                .status(400)
                .json({ message: "Matric number already registered" });
        const student = await Student_1.default.create({
            matricNumber: matricNumber.toUpperCase().trim(),
            surname: surname.trim(),
            firstName: firstName.trim(),
            email: email.trim().toLowerCase(),
            part: normalizePart(part),
            photo: req.file ? `/uploads/images/${req.file.filename}` : null,
        });
        res.status(201).json(student);
    }
    catch (err) {
        res.status(500).json({ message: err.message || "Server error" });
    }
});
// ── Update student ──
router.put("/:id", auth_1.adminMiddleware, upload_1.imageUpload.single("photo"), async (req, res) => {
    try {
        const update = { ...req.body };
        if (update.part !== undefined)
            update.part = normalizePart(update.part);
        if (req.file)
            update.photo = `/uploads/images/${req.file.filename}`;
        if (update.matricNumber)
            update.matricNumber = update.matricNumber.toUpperCase().trim();
        const student = await Student_1.default.findByIdAndUpdate(req.params.id, update, {
            new: true,
            runValidators: true,
        });
        if (!student)
            return res.status(404).json({ message: "Student not found" });
        res.json(student);
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── Toggle active ──
router.patch("/:id/toggle", auth_1.adminMiddleware, async (req, res) => {
    try {
        const student = await Student_1.default.findById(req.params.id);
        if (!student)
            return res.status(404).json({ message: "Student not found" });
        student.isActive = !student.isActive;
        await student.save();
        res.json(student);
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
// ── Delete single student ──
router.delete("/:id", auth_1.adminMiddleware, async (req, res) => {
    try {
        await Student_1.default.findByIdAndDelete(req.params.id);
        res.json({ message: "Student removed" });
    }
    catch {
        res.status(500).json({ message: "Server error" });
    }
});
module.exports = router;
