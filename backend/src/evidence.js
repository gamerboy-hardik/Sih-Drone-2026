const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");

const DEFAULT_MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const SAFE_EVIDENCE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}\.(?:jpg|jpeg)$/i;

function validateEvidenceFilename(filename) {
  return typeof filename === "string"
    && SAFE_EVIDENCE_FILENAME.test(filename)
    && !filename.includes("..")
    && path.basename(filename) === filename;
}

function isJpeg(buffer) {
  return buffer.length >= 4
    && buffer[0] === 0xff
    && buffer[1] === 0xd8
    && buffer[buffer.length - 2] === 0xff
    && buffer[buffer.length - 1] === 0xd9;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function existingChecksum(filePath) {
  try {
    return sha256(await fs.promises.readFile(filePath));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function httpError(status, code) {
  const error = new Error(code);
  error.status = status;
  error.publicCode = code;
  return error;
}

function createEvidenceUpload({ evidenceDir, maxBytes = DEFAULT_MAX_EVIDENCE_BYTES }) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 0, parts: 2 },
    fileFilter: (_request, file, callback) => {
      if (file.mimetype !== "image/jpeg") {
        return callback(httpError(415, "unsupported_evidence_type"));
      }
      return callback(null, true);
    },
  }).single("evidence");

  return [
    (request, _response, next) => {
      if (!validateEvidenceFilename(request.params.filename)) {
        return next(httpError(400, "invalid_filename"));
      }
      return next();
    },
    upload,
    async (request, response, next) => {
      try {
        const filename = request.params.filename;
        if (!request.file) {
          throw httpError(400, "evidence_file_required");
        }
        if (!isJpeg(request.file.buffer)) {
          throw httpError(415, "invalid_evidence_content");
        }

        const checksum = sha256(request.file.buffer);
        const expectedChecksum = request.get("x-evidence-sha256");
        if (expectedChecksum && !/^[a-f0-9]{64}$/i.test(expectedChecksum)) {
          throw httpError(400, "invalid_evidence_checksum");
        }
        if (expectedChecksum && checksum !== expectedChecksum.toLowerCase()) {
          throw httpError(400, "evidence_checksum_mismatch");
        }

        await fs.promises.mkdir(evidenceDir, { recursive: true });
        const targetPath = path.resolve(evidenceDir, filename);
        if (path.dirname(targetPath) !== evidenceDir) {
          throw httpError(400, "invalid_filename");
        }

        const currentChecksum = await existingChecksum(targetPath);
        if (currentChecksum !== null) {
          if (currentChecksum !== checksum) {
            throw httpError(409, "evidence_conflict");
          }
          return response.status(200).json({ success: true, duplicate: true, filename, sha256: checksum });
        }

        let handle;
        try {
          handle = await fs.promises.open(targetPath, "wx");
          await handle.writeFile(request.file.buffer);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
          const racedChecksum = await existingChecksum(targetPath);
          if (racedChecksum !== checksum) throw httpError(409, "evidence_conflict");
          return response.status(200).json({ success: true, duplicate: true, filename, sha256: checksum });
        } finally {
          if (handle) await handle.close();
        }

        return response.status(201).json({ success: true, duplicate: false, filename, sha256: checksum });
      } catch (error) {
        return next(error);
      }
    },
  ];
}

module.exports = {
  DEFAULT_MAX_EVIDENCE_BYTES,
  createEvidenceUpload,
  validateEvidenceFilename,
};

