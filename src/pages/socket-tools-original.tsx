import Head from "next/head";
import React from "react";

// The original Vue app, built from github.com/tdeckard2000/WebSocket-ESP8266-Vue
// with relative image paths, a 5 second wait between reconnects, and its dark
// colors always on ("@media all" in the built CSS).
export default function SocketToolsOriginal() {
  return (
    <>
      <Head>
        <title>Socket Tools</title>
        <meta name="description" content="The original web page for Trent's ESP8266 WebSocket project." />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <iframe
        src="/socket_tools/original/index.html"
        title="Socket Tools"
        style={{ background: "#181818", border: 0, height: "100%", inset: 0, position: "fixed", width: "100%" }}
      />
    </>
  );
}
