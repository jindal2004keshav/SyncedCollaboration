const User = require("../models/userModel");
const {setUser, getUser} = require("../utils/auth");
const bcrypt = require("bcrypt");
const HttpError = require("../models/httpError");

const handleUserSignup = async (req, res, next) => {
    console.log("reached: signup controller");
    const {name, email, password} = req.body;
    
    if(!name || !email || !password) {
        return next(new HttpError("All fields are required", 400));
    }

    try {
        const hasedPassword = await bcrypt.hash(password, 10);
        
        const newUser = await User.create({name, email, password: hasedPassword});
        
        try{
            const token = setUser(newUser);
            res.cookie("uid", token, {
                httpOnly: true,
                secure: false,
                sameSite: "lax",
            });
            res.status(201).json({
                success: true,
                message: "User Signed Up Successfully",
                data: {
                    user: newUser
                }
            });
        } catch(tokenErr){
            console.log("Error setting authentication cookie:", tokenErr.message);
            return next(new HttpError("User created but failed to set authentication cookie", 500));
        } 
    } catch(err){
        console.log("Internal Error Creating User", err);
        return next(new HttpError(`Internal Error Creating User: ${err.message}`, 500));
    }
    
}

const handleUserLogin = async (req, res, next) => {
    const {email, password} = req.body;
    console.log("reached: login controller");
    console.log("email: ", email);
    console.log("password: ", password);
    
    if(!email || !password) {
        return next(new HttpError("All fields are required", 400));
    }
    
    try{
        const logingUser = await User.findOne({email : email});
        const isMatch = logingUser ? await bcrypt.compare(password, logingUser.password) : false;
        console.log("isMatch: ", isMatch);
        console.log("logingUser: ", logingUser);
        if(!isMatch || !logingUser){
            return next(new HttpError("Email or password is wrong", 400));
        } else{
            try{
                const token = setUser(logingUser);
                res.cookie("uid", token, {
                    httpOnly: true,
                    secure: false,
                    sameSite: "lax",
                });
                res.status(200).json({
                    success: true,
                    message: "logged in successfully",
                    data: {
                        user: {...logingUser._doc, password: undefined}
                    }
                });
            }
            catch(err){
                return next(new HttpError("internal error setting cookie", 500));
            }
        }
    } catch(err){
        res.status(500).json({
            message : "Internal error while loggin",
            error : err,
        });
    }
}

const handleUserLogout = async (req, res, next) => {
    const token = req.cookies.uid;
    console.log("reached: logout controller");
    
    if(!token){
        return next(new HttpError("No token provided", 400));
    }
    
    try{
        const verifiedToken = getUser(token);
        console.log("verifiedToken: ", verifiedToken);
        if(!verifiedToken){
            return next(new HttpError("Invalid token", 400));
        }
        res.clearCookie("uid");
        res.status(200).json({
            success: true,
            message: "logged out successfully",
        });
    } catch(err){
        console.log("Internal error while logging out", err);
        res.status(500).json({
            message : "Internal error while logging out",
            error : err,
        });
    }
}

const handleGetCurrentUser = async (req, res, next) => {
  const user = req.user; 
  console.log("Get User called");

  if (!user?._id) {
    return next(new HttpError("User not authenticated", 401));
  }

  try {
    const currentUser = await User.findById(user._id).select("-password");

    if (!currentUser) {
      return next(new HttpError("User not found", 404));
    }

    return res.status(200).json({
      success: true,
      data: {
        user: currentUser
      }
    });
  } catch (err) {
    console.log("Internal error while fetching current user", err);
    return next(new HttpError("Internal error while fetching current user", 500));
  }
};

const handleTest = (req, res, next) => {
    console.log(req.user._id, req.user.email);
    res.status(200).json({
        success: true,
        message: "Test successful",
    });
}

module.exports = {
    handleUserLogin,
    handleUserSignup,
    handleUserLogout,
    handleGetCurrentUser,
    handleTest

}

