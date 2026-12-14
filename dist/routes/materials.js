"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const multer_1 = __importDefault(require("multer"));
const supabase_1 = require("../lib/supabase");
const Material_1 = __importDefault(require("../models/Material"));
const auth_1 = require("../middleware/auth");
const router = express_1.default.Router();
// ── Multer: memory storage, 50 MB limit ──────────────────────────────────────
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const allowed = [
            "application/pdf",
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ];
        if (allowed.includes(file.mimetype)) {
            cb(null, true);
        }
        else {
            cb(new Error(`File type not allowed: ${file.mimetype}`));
        }
    },
});
// ── Constants ─────────────────────────────────────────────────────────────────
const BUCKET = "materials";
// ── Helpers ───────────────────────────────────────────────────────────────────
/** Build a clean, organised storage path */
const buildStoragePath = (courseCode, type, fileName) => {
    const safe = fileName.replace(/[^a-zA-Z0-9_\-.]/g, "_");
    return `${type}/${courseCode}/${Date.now()}_${safe}`;
};
/** Get Supabase public URL for a storage path */
const getPublicUrl = (path) => {
    const { data } = supabase_1.supabase.storage.from(BUCKET).getPublicUrl(path);
    return data.publicUrl;
};
/** Map file extension → MIME type */
const getMimeType = (fileName) => {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    const map = {
        pdf: "application/pdf",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        doc: "application/msword",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xls: "application/vnd.ms-excel",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ppt: "application/vnd.ms-powerpoint",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    return map[ext] ?? "application/octet-stream";
};
/** Sanitise a string for use in a Content-Disposition filename */
const safeFileName = (name) => name.replace(/[^a-zA-Z0-9_\-.]/g, "_");
// ── GET /materials ────────────────────────────────────────────────────────────
router.get("/", auth_1.studentMiddleware, async (req, res) => {
    try {
        const { type, part, search, courseCode } = req.query;
        const query = {};
        if (type)
            query.type = type;
        if (part)
            query.part = Number(part);
        if (courseCode)
            query.courseCode = { $regex: String(courseCode), $options: "i" };
        if (search) {
            const s = String(search).trim();
            query.$or = [
                { courseCode: { $regex: s, $options: "i" } },
                { courseTitle: { $regex: s, $options: "i" } },
                { year: { $regex: s, $options: "i" } },
            ];
        }
        const materials = await Material_1.default.find(query).sort({ uploadedAt: -1 });
        res.json(materials);
    }
    catch (err) {
        console.error("GET /materials error:", err);
        res.status(500).json({ message: "Server error" });
    }
});
// ── POST /materials — single file upload (admin) ──────────────────────────────
router.post("/", auth_1.adminMiddleware, upload.single("file"), async (req, res) => {
    try {
        // ── TEMPORARY DEBUG — remove after fix ──
        console.log("req.body:", req.body);
        console.log("req.file:", req.file);
        const { type, courseCode, courseTitle, part, year } = req.body;
        // ── Validation ──
        if (!req.file)
            return res.status(400).json({ message: "No file uploaded." });
        if (!type || !courseCode || !courseTitle || !part)
            return res.status(400).json({
                message: "Missing required fields: type, courseCode, courseTitle, part.",
            });
        const validTypes = ["lecture_note", "past_question"];
        if (!validTypes.includes(type))
            return res.status(400).json({
                message: `Invalid type. Must be one of: ${validTypes.join(", ")}`,
            });
        if (type === "past_question" && !year)
            return res
                .status(400)
                .json({ message: "Exam year is required for past questions." });
        const code = courseCode.trim().toUpperCase();
        const storagePath = buildStoragePath(code, type, req.file.originalname);
        const mimeType = getMimeType(req.file.originalname);
        // ── Upload to Supabase Storage ──
        const { error: uploadError } = await supabase_1.supabase.storage
            .from(BUCKET)
            .upload(storagePath, req.file.buffer, {
            contentType: mimeType,
            upsert: false,
        });
        if (uploadError) {
            console.error("Supabase upload error:", uploadError);
            return res
                .status(500)
                .json({ message: `Storage error: ${uploadError.message}` });
        }
        const fileUrl = getPublicUrl(storagePath);
        const material = await Material_1.default.create({
            type,
            courseCode: code,
            courseTitle: courseTitle.trim(),
            part: Number(part),
            year: type === "past_question" ? year?.trim() || undefined : undefined,
            fileUrl,
            downloadUrl: fileUrl,
            fileName: req.file.originalname,
            fileSize: req.file.size,
            storagePath,
            downloads: 0,
        });
        res.status(201).json(material);
    }
    catch (err) {
        console.error("POST /materials error:", err);
        res.status(500).json({ message: err.message });
    }
});
// ── POST /materials/bulk — bulk add via URL list (admin) ──────────────────────
// Accepts an array of materials with pre-existing URLs (Supabase or legacy Drive)
router.post("/bulk", auth_1.adminMiddleware, async (req, res) => {
    try {
        const { materials } = req.body;
        if (!Array.isArray(materials) || materials.length === 0)
            return res.status(400).json({ message: "No materials provided." });
        const results = { added: 0, skipped: 0, errors: [] };
        for (const m of materials) {
            try {
                const rawUrl = String(m.fileUrl || m.driveUrl || "").trim();
                const part = Number(m.part);
                const code = String(m.courseCode || "")
                    .replace(/\s+/g, "")
                    .toUpperCase();
                if (!rawUrl || !part) {
                    results.errors.push(`Skipped ${code || m.fileName || "unknown"}: missing ${!rawUrl ? "link" : "part"}`);
                    results.skipped++;
                    continue;
                }
                // Turn a Drive "view" link into a direct file link
                const id = rawUrl.match(/drive\.google\.com\/file\/d\/([\w-]+)/)?.[1];
                const fileUrl = id
                    ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`
                    : rawUrl;
                const courseCode = code || "GENERAL";
                const fileName = String(m.fileName || `${courseCode}.pdf`).trim();
                const courseTitle = String(m.courseTitle || "").trim() ||
                    fileName.replace(/\.[^.]+$/, "");
                const year = String(m.year || "").trim() || undefined;
                const type = String(m.type || "").trim() ||
                    (year ? "past_question" : "lecture_note");
                await Material_1.default.create({
                    type,
                    courseCode,
                    courseTitle,
                    part,
                    year,
                    fileUrl,
                    downloadUrl: fileUrl,
                    fileName,
                    fileSize: 0,
                    storagePath: null,
                    downloads: 0,
                });
                results.added++;
                console.log(`Added ${results.added}/${materials.length}: ${courseCode} - ${fileName}`);
            }
            catch (err) {
                results.errors.push(`Error for ${m.courseCode || "unknown"}: ${err.message}`);
                results.skipped++;
            }
        }
        console.log(`Bulk upload done: ${results.added} added, ${results.skipped} skipped.`, results.errors);
        res.status(201).json({
            message: `${results.added} material(s) added, ${results.skipped} skipped.`,
            ...results,
        });
    }
    catch (err) {
        console.error("POST /materials/bulk error:", err);
        res.status(500).json({ message: err.message });
    }
});
// ── GET /materials/:id/file — view or download a file ────────────────────────
router.get("/:id/file", auth_1.studentMiddleware, async (req, res) => {
    try {
        const material = await Material_1.default.findById(req.params.id);
        if (!material)
            return res.status(404).json({ message: "Material not found." });
        const isDownload = req.query.download === "true";
        // Track downloads asynchronously (don't block the response)
        if (isDownload) {
            Material_1.default.findByIdAndUpdate(req.params.id, {
                $inc: { downloads: 1 },
            }).catch((err) => console.error("Download count update failed:", err));
        }
        // ── Supabase file: redirect to public URL ──
        if (material.storagePath) {
            return res.redirect(302, material.fileUrl);
        }
        // ── Legacy Google Drive file: proxy through server ──
        const https = require("https");
        const url = material.fileUrl;
        const ext = material.fileName?.split(".").pop() || "pdf";
        const fileName = safeFileName(`${material.courseCode}_${material.courseTitle}.${ext}`);
        const request = https.get(url, (stream) => {
            if (stream.statusCode !== 200) {
                res
                    .status(502)
                    .json({ message: `Upstream returned ${stream.statusCode}` });
                stream.resume();
                return;
            }
            res.setHeader("Content-Type", getMimeType(fileName));
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Content-Disposition", isDownload ? `attachment; filename="${fileName}"` : "inline");
            if (stream.headers["content-length"])
                res.setHeader("Content-Length", stream.headers["content-length"]);
            stream.on("error", (err) => {
                console.error("Drive stream error:", err);
                if (!res.headersSent)
                    res.status(500).json({ message: "Stream error." });
            });
            stream.pipe(res);
        });
        request.on("error", (err) => {
            console.error("Drive request error:", err);
            if (!res.headersSent)
                res
                    .status(500)
                    .json({ message: "Failed to fetch file from storage." });
        });
        request.setTimeout(30000, () => {
            request.destroy();
            if (!res.headersSent)
                res.status(504).json({ message: "Request timed out." });
        });
    }
    catch (err) {
        console.error("GET /:id/file error:", err);
        res.status(500).json({ message: "Server error." });
    }
});
// ── PATCH /materials/:id — edit metadata ──────────────────────────────────────
router.patch("/:id", auth_1.adminMiddleware, async (req, res) => {
    try {
        const { courseCode, courseTitle, part, year, type } = req.body;
        const update = {};
        if (courseCode !== undefined)
            update.courseCode = courseCode.trim().toUpperCase();
        if (courseTitle !== undefined)
            update.courseTitle = courseTitle.trim();
        if (part !== undefined)
            update.part = Number(part);
        if (year !== undefined)
            update.year = year?.trim() || undefined;
        if (type !== undefined)
            update.type = type;
        if (Object.keys(update).length === 0)
            return res.status(400).json({ message: "No fields provided to update." });
        const material = await Material_1.default.findByIdAndUpdate(req.params.id, update, {
            new: true,
            runValidators: true,
        });
        if (!material)
            return res.status(404).json({ message: "Material not found." });
        res.json(material);
    }
    catch (err) {
        console.error("PATCH /:id error:", err);
        res.status(500).json({ message: err.message });
    }
});
// ── DELETE /materials/:id ─────────────────────────────────────────────────────
router.delete("/:id", auth_1.adminMiddleware, async (req, res) => {
    try {
        const material = await Material_1.default.findById(req.params.id);
        if (!material)
            return res.status(404).json({ message: "Material not found." });
        // Remove file from Supabase Storage (only if uploaded there)
        if (material.storagePath) {
            const { error } = await supabase_1.supabase.storage
                .from(BUCKET)
                .remove([material.storagePath]);
            if (error)
                console.error("Supabase delete error:", error.message);
            // Still proceed with DB deletion even if storage delete fails
        }
        await material.deleteOne();
        res.json({ message: "Material deleted successfully." });
    }
    catch (err) {
        console.error("DELETE /:id error:", err);
        res.status(500).json({ message: "Server error." });
    }
});
module.exports = router;
