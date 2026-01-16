const express = require("express");
const { authenticator } = require("../middlewares/authenticateMiddleware");
const { handleGetLatestVersion } = require("../controllers/windowController");
const router = express.Router();

router.get("/:windowid/latest", authenticator, handleGetLatestVersion);


module.exports = router;