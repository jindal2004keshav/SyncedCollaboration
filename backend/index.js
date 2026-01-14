const express = require("express");
const dotenv = require("dotenv");
dotenv.config();
const http = require("http");
const {Server} = require("socket.io");
const userRoutes = require("./routes/userRoutes");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const app = express();
const connectMongoDB = require("./utils/connection");
const HttpError = require("./models/httpError");


app.use(cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true
}));

app.use(express.urlencoded());
app.use(express.json());
app.use(cookieParser());

app.use("/api/v1/users", userRoutes);

app.use((req, res, next) => {
    return next(new HttpError("Could not find this   route", 404));
});

// Global Error Handler
app.use((error, req, res, next) => {
    if (res.headerSent) {
      return next(error);
    }
    const status = typeof error.code === 'number' ? error.code : 500;
    res.status(status || 500);
    res.json({ message: error.message || "An unknown error occurred!" });
});

// connectMongoDB(process.env.MONGODB_URI);
// app.listen(process.env.SERVER_PORT || 8081, () => console.log("Server started on port 8081"));

const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: process.env.FRONTEND_URL || "http://localhost:5173",
        credentials: true
    },
    maxHttpBufferSize: 1e8,
})

const clientToRoom = new Map();
const roomToClients = new Map();
const dataRequesters = new Set();

io.on('connection', (socket) => {
    console.log("A user connected");

    socket.on("disconnect", () => {
        console.log("User disconnected");
        dataRequesters.delete(socket.id);
    })

    socket.on("message", (data) => {
        console.log("Message received: ", data);
        if(!data.isSyncData && data.componentName === clientToRoom.get(socket.id)) {
            socket.to(data.componentName).emit("message", data);
        }
    })

    socket.on("syncData", (data) => {
        console.log("Sync data received, forwarding to requesting clients: ", data);
        dataRequesters.forEach((requesterId) => {
            if(requesterId.socketId !== socket.id && data.componentName === requesterId.componentName) {
                io.to(requesterId.socketId).emit("syncData", data);
                dataRequesters.delete(requesterId);
            }
        });
        dataRequesters.forEach((requesterId) => {
            console.log("requesterId: ", requesterId, " with component name: ", requesterId.componentName);
        });
    })

    socket.on("routeChanged", (componentName) => {
        const currentRoom = clientToRoom.get(socket.id);
        console.log("Component changed from: ",currentRoom, "to: ", componentName.path, " with socket id: ", socket.id);
        clientToRoom.set(socket.id, componentName.path);
        if(currentRoom) {
            socket.leave(currentRoom);
        }
        socket.join(componentName.path);
        if(roomToClients.has(currentRoom)) {
            roomToClients.get(currentRoom).delete(socket.id);
            if(roomToClients.get(currentRoom).size === 0) {
                roomToClients.delete(currentRoom);
            }
        }
        if(roomToClients.has(componentName.path)) {
            roomToClients.get(componentName.path).add(socket.id);
            dataRequesters.add({socketId: socket.id, componentName: componentName.path});
        } else {
            roomToClients.set(componentName.path, new Set([socket.id]));
        }
        socket.to(componentName.path).emit("message", {isSyncData: true});
    })
});

// server.listen(process.env.SOCKET_PORT || 8080, () => console.log("Server started on port 8080"));

async function start() {
  try {
      await connectMongoDB(process.env.MONGODB_URI);
      server.listen(process.env.SOCKET_PORT || 8080, () => console.log("Listening", process.env.SOCKET_PORT || 8080));
  } catch (err) {
    console.error("Mongo connection failed:", err);
    process.exit(1);
  }
}

start();