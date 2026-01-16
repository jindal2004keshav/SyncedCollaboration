const express = require("express");
const { handleUserLogin, handleUserSignup, handleUserLogout, handleGetCurrentUser, handleTest } = require("../controllers/authController");
const {authenticator} = require("../middlewares/authenticateMiddleware");
const router = express.Router();


// Auth Routes
router.post("/login", handleUserLogin);
router.post("/signup", handleUserSignup);
router.post("/logout",authenticator ,handleUserLogout);
router.post("/test", authenticator, handleTest);
router.get("/me", authenticator, handleGetCurrentUser);


module.exports = router;
