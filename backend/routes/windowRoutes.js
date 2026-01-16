const express = require("express");
const { authenticator } = require("../middlewares/authenticateMiddleware");
const { handleGetLatestVersion, handleGetVersionHistory } = require("../controllers/windowController");
const { handleImageUpload, upload } = require("../controllers/uploadController");
const router = express.Router();

router.get("/:windowid/latest", authenticator, handleGetLatestVersion);
router.get("/:windowid/versionhistory", authenticator, handleGetVersionHistory);
router.post("/upload-image", authenticator, upload.single('image'), handleImageUpload);

module.exports = router;