import net from "node:net";

const HOST = "127.0.0.1";
const PORT = 3000;
const server = net.createServer();

server.unref();
server.once("error", (error) => {
  console.error(error && error.code === "EADDRINUSE" ? "PORT_3000_OCCUPIED" : "PORT_3000_CHECK_FAILED");
  process.exitCode = 1;
});
server.listen({ host: HOST, port: PORT, exclusive: true }, () => {
  server.close((error) => {
    if (error) {
      console.error("PORT_3000_CHECK_FAILED");
      process.exitCode = 1;
      return;
    }
    console.log("PORT_3000_FREE");
  });
});
