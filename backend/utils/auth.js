const jwt = require('jsonwebtoken');
const HttpError = require('../models/httpError');

const JSON_SECRET = process.env.JSON_SECRET;
const TOKEN_EXPIRATION = process.env.TOKEN_EXPIRATION;

const setUser = (user) => {
    if(!user || !user._id || !user.email) {
        // console.log("user: ", user._id, user.email);
        throw new HttpError("Invalid user object passed to setUser()", 500);
    }

    if(!JSON_SECRET){
        throw new HttpError("JSON_SECRET is not defined", 500);
    }

    const payload = {
        _id: user._id,
        email: user.email
    }

    try{
        const token = jwt.sign(payload, JSON_SECRET, { expiresIn: TOKEN_EXPIRATION });
        return token;
    }catch(error){
        throw new HttpError("Failed to generate token", 500);
    }
    
}

const getUser = (token) => {
    if(!token) {
        throw new HttpError("No token provided", 401);
    }

    if(!JSON_SECRET){
        throw new HttpError("JSON_SECRET is not defined", 500);
    }

    try{
        const decodedToken = jwt.verify(token, JSON_SECRET);
        return decodedToken;
    }catch(error){
        throw new HttpError("Invalid token", 401);
    }
}

module.exports = {
    setUser,
    getUser
}