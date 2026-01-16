const {getUser} = require("../utils/auth");
const HttpError = require("../models/httpError");


const authenticator = (req, res, next) => {
    const token = req.cookies.uid;
    
    if(!token) {
        return next(new HttpError("No token provided", 401));
    }
    
    const verifiedToken = getUser(token);
    // console.log("verifiedToken._id: ", verifiedToken._id, "verifiedToken.email: ", verifiedToken.email);
    if(!verifiedToken) {
        return next(new HttpError("Invalid token", 401));
    }
    req.user = {
        email: verifiedToken.email,
        _id: verifiedToken._id
    };
    next();
}

module.exports = {authenticator};
