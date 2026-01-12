const express = require("express");
const http = require("http");
const {Server} = require("socket.io");

const app = express();

const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "*",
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
        if(!data.isSyncData) {
            socket.broadcast.emit("message", data);
        }
    })

    // socket.on("requireData", () => {
    //     console.log("Require data requested from: ", socket.id);
    //     dataRequesters.add(socket.id);
    //     socket.broadcast.emit("message", {isSyncData: true});
    // })

    socket.on("syncData", (data) => {
        console.log("Sync data received, forwarding to requesting clients: ", data);
        dataRequesters.forEach((requesterId) => {
            console.log("requesterId: ", requesterId, " with component name: ", requesterId.componentName);
            if(requesterId.socketId !== socket.id && data.componentName === requesterId.componentName) {
                console.log("forwarding data to: ", requesterId.socketId, " with component name: ", data.componentName);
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

server.listen(8080, () => console.log("Server started on port 8080"));
