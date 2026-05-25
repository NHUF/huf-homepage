"use strict";

const { createApp } = require("./src/app");

const host = process.env.HOST || "127.0.0.1";
const port = Number.parseInt(process.env.PORT || "3000", 10);

createApp()
    .then(({ app, close }) => {
        const server = app.listen(port, host, () => {
            console.log(`Homepage gestartet: http://${host}:${port}`);
        });

        function shutdown() {
            server.close(() => {
                close();
                process.exit(0);
            });
        }

        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
    })
    .catch((error) => {
        console.error("Die Anwendung konnte nicht gestartet werden:", error);
        process.exitCode = 1;
    });
