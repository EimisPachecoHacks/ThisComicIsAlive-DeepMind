
/**
 * COMIC LIBRARY BACKEND (Serverless Cloud Function)
 * 
 * VERSION: 3.2 (Added Delete Support)
 * 
 * FIXES:
 * - "Function 'helloHttp' is not defined" error by registering multiple entry points.
 * - 400 "Invalid Action" by defaulting to download if filename is present.
 * - 403 "Forbidden" via service-account-level streaming.
 * - Added 'delete' action.
 */

const functions = require('@google-cloud/functions-framework');
const { Storage } = require('@google-cloud/storage');
const Busboy = require('busboy');
const path = require('path');
const os = require('os');
const fs = require('fs');

const storage = new Storage();
const BUCKET_NAME = process.env.BUCKET_NAME || 'this-comic-is-alive-library';

const comicLibraryHandler = async (req, res) => {
  // 1. ROBUST CORS
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization');
  res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).send('');
  }

  try {
    const bucket = storage.bucket(BUCKET_NAME);
    const action = (req.query.action || '').toLowerCase();
    const filename = req.query.filename;

    console.log(`[V3.2] Incoming request - Action: ${action}, Filename: ${filename}, Method: ${req.method}`);

    // --- ACTION: PING ---
    if (action === 'ping') {
        return res.status(200).json({ version: "3.2", status: "ready", entryPoint: "multi" });
    }

    // --- ACTION: DELETE ---
    if (action === 'delete') {
      if (!filename) {
        return res.status(400).send("Error: 'filename' parameter missing for deletion.");
      }
      const decodedName = decodeURIComponent(filename);
      const file = bucket.file(decodedName);

      const [exists] = await file.exists();
      if (!exists) {
        return res.status(404).send("File not found");
      }

      await file.delete();
      console.log(`[DELETE] Deleted file: ${decodedName}`);
      return res.status(200).json({ success: true, message: "Deleted successfully" });
    }

    // --- ACTION: DOWNLOAD / PROXY ---
    // We trigger download if action is 'download' OR if a filename is provided (fallback)
    if (action === 'download' || filename) {
        if (!filename) {
            return res.status(400).send("Error: 'filename' parameter missing for download.");
        }
        
        const decodedName = decodeURIComponent(filename);
        const file = bucket.file(decodedName);
        
        const [exists] = await file.exists();
        if (!exists) {
            console.error(`[DOWNLOAD] 404: File not found: ${decodedName}`);
            return res.status(404).send(`File not found: ${decodedName}`);
        }

        const [metadata] = await file.getMetadata();
        
        res.set('Content-Type', metadata.contentType || 'application/octet-stream');
        res.set('Content-Length', metadata.size);
        res.set('Cache-Control', 'public, max-age=3600');
        res.set('Content-Disposition', `inline; filename="${filename}"`);
        
        console.log(`[DOWNLOAD] Streaming file: ${decodedName} (${metadata.size} bytes)`);
        
        const readStream = file.createReadStream();
        readStream.on('error', (err) => {
            console.error("[DOWNLOAD] Stream failure:", err);
            if (!res.headersSent) res.status(500).send("Cloud storage stream failure.");
        });

        readStream.pipe(res);
        return;
    }

    // --- ACTION: LIST ---
    if (action === 'list') {
      const [files] = await bucket.getFiles();
      const fileList = files.map(file => ({
        name: file.name,
        contentType: file.metadata.contentType || 'application/octet-stream',
        updated: file.metadata.updated,
        size: parseInt(file.metadata.size, 10)
      }));
      return res.status(200).json({ files: fileList });
    }

    // --- ACTION: UPLOAD ---
    if (action === 'upload' || req.method === 'POST') {
      const busboy = Busboy({ headers: req.headers });
      const tmpdir = os.tmpdir();
      let uploadOp = null;

      busboy.on('file', (fieldname, file, info) => {
        const { filename, mimeType } = info;
        const destination = path.join(tmpdir, filename);
        const writeStream = fs.createWriteStream(destination);
        file.pipe(writeStream);

        uploadOp = new Promise((resolve, reject) => {
          writeStream.on('finish', async () => {
            try {
              await bucket.upload(destination, {
                destination: filename,
                metadata: { contentType: mimeType }
              });
              fs.unlinkSync(destination);
              resolve({ name: filename, contentType: mimeType });
            } catch (err) { reject(err); }
          });
          writeStream.on('error', reject);
        });
      });

      busboy.on('finish', async () => {
        if (uploadOp) {
            try {
                const result = await uploadOp;
                res.status(200).json(result);
            } catch (e) {
                res.status(500).send(`Upload process failed: ${e.message}`);
            }
        } else {
            res.status(400).send("No file data found in request body.");
        }
      });

      if (req.rawBody) busboy.end(req.rawBody); else req.pipe(busboy);
      return;
    }

    // Fallback
    res.status(400).send(`Invalid Action: '${action}'. Supported: ping, list, upload, download, delete. [CloudProxy v3.2]`);
    
  } catch (error) {
    console.error("[FATAL ERROR]", error);
    res.status(500).send(`Server Error: ${error.message}`);
  }
};

// REGISTER BOTH NAMES TO PREVENT DEPLOYMENT FAILURE
functions.http('comicLibrary', comicLibraryHandler);
functions.http('helloHttp', comicLibraryHandler);
