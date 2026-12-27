import Head from "next/head";
import React, { useEffect, useRef, useState } from "react";
import styles from "@/styles/SocketTools.module.css";

type Message = { id: number; text: string };

const MAX_MESSAGES = 200;
const NETWORK_DELAY = 90;
const BEEP = 300;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs an action while a button is held, by mouse, touch or keyboard.
function holdHandlers(press: () => void, release: () => void) {
  const isKey = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter";
  return {
    onPointerDown: (e: React.PointerEvent) => { if (e.button === 0) press(); },
    onPointerUp: release,
    onPointerLeave: release,
    onPointerCancel: release,
    onKeyDown: (e: React.KeyboardEvent) => { if (isKey(e) && !e.repeat) { e.preventDefault(); press(); } },
    onKeyUp: (e: React.KeyboardEvent) => { if (isKey(e)) { e.preventDefault(); release(); } },
    onBlur: release,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

export default function SocketTools() {
  // What the web page knows, learned only from messages.
  const [messages, setMessages] = useState<Message[]>([
    { id: 0, text: "buttonUp" },
    { id: 1, text: "roomLightsOn" },
  ]);
  const [buttonDown, setButtonDown] = useState(false);
  const [bulbOn, setBulbOn] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);

  // The simulated board and the room it sits in.
  const [led, setLed] = useState(false);
  const [buzzing, setBuzzing] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [roomLight, setRoomLight] = useState(true);

  const mounted = useRef(true);
  const nextId = useRef(2);
  const roomLightRef = useRef(true);
  const pressedRef = useRef(false);
  const ledHeld = useRef(false);
  const boardQueue = useRef<Promise<void>>(Promise.resolve());
  const audio = useRef<AudioContext | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      audio.current?.close().catch(() => {});
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    if (autoScroll && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, autoScroll]);

  // The real server passed every message to everyone connected, including the sender.
  const broadcast = (text: string) => {
    if (!mounted.current) return;
    const id = nextId.current++;
    setMessages((list) => [...list, { id, text }].slice(-MAX_MESSAGES));
    if (text === "buttonDown") setButtonDown(true);
    if (text === "buttonUp") setButtonDown(false);
    if (text === "roomLightsOn") setBulbOn(true);
    if (text === "roomLightsOff") setBulbOn(false);
  };

  // The board does one thing at a time, so work waits its turn.
  const onBoard = (work: () => void | Promise<void>) => {
    boardQueue.current = boardQueue.current.then(async () => {
      await wait(NETWORK_DELAY);
      if (mounted.current) await work();
    });
  };

  const beep = () => {
    const context = audio.current;
    if (!context || context.state !== "running") return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.type = "square";
    tone.frequency.value = 2300;
    volume.gain.value = 0.025;
    tone.connect(volume).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + BEEP / 1000);
  };

  const handleOnBoard = async (command: string) => {
    if (command === "LED_ON" || command === "LED_OFF") {
      setLed(command === "LED_ON");
      broadcast(`ESP1 Received ${command}`);
    } else if (command === "REQUEST_ROOM_LIGHT_STATE") {
      broadcast(roomLightRef.current ? "roomLightsOn" : "roomLightsOff");
    } else if (command === "SOUND_BUZZER") {
      broadcast("ESP1 Sounding Buzzer...");
      for (let i = 0; i < 3 && mounted.current; i++) {
        setBuzzing(true);
        beep();
        await wait(BEEP);
        setBuzzing(false);
        await wait(BEEP);
      }
      broadcast("ESP1 Done Sounding Buzzer");
    }
  };

  const send = (command: string) => {
    broadcast(command);
    onBoard(() => handleOnBoard(command));
  };

  const soundBuzzer = () => {
    // Browsers only allow sound that starts from a click or tap.
    if (!audio.current && typeof AudioContext !== "undefined") audio.current = new AudioContext();
    audio.current?.resume().catch(() => {});
    send("SOUND_BUZZER");
  };

  const holdLed = (on: boolean) => {
    if (ledHeld.current === on) return;
    ledHeld.current = on;
    send(on ? "LED_ON" : "LED_OFF");
  };

  const pressButton = (down: boolean) => {
    if (pressedRef.current === down) return;
    pressedRef.current = down;
    setPressed(down);
    onBoard(() => broadcast(down ? "buttonDown" : "buttonUp"));
  };

  const toggleRoomLight = () => {
    const on = !roomLightRef.current;
    roomLightRef.current = on;
    setRoomLight(on);
    onBoard(() => broadcast(on ? "roomLightsOn" : "roomLightsOff"));
  };

  const boardButton = holdHandlers(() => pressButton(true), () => pressButton(false));

  return (
    <>
      <Head>
        <title>Socket Tools</title>
        <meta name="description" content="A simulation of Trent's ESP8266 board talking to a web page over a WebSocket." />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <div className={styles.page}>
        <header className={styles.header}>
          <h1>Socket Tools</h1>
          <p>
            The original page controlled this board, which I built, over a WebSocket.
            Here, the board is simulated in your browser.
          </p>
        </header>
        <div className={styles.panels}>
          <section className={styles.panel} aria-labelledby="web-page">
            <h2 id="web-page">The web page</h2>
            <div className={styles.commands}>
              <button type="button" onClick={() => send("LED_ON")}>LED ON</button>
              <button type="button" onClick={() => send("LED_OFF")}>LED OFF</button>
              <button type="button" {...holdHandlers(() => holdLed(true), () => holdLed(false))}>LED HOLD</button>
              <button type="button" onClick={soundBuzzer}>BUZZER</button>
            </div>
            <div className={styles.states}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/socket_tools/${buttonDown ? "buttonDown" : "buttonUp"}.png`}
                alt={buttonDown ? "Board button is pressed" : "Board button is not pressed"}
                width={69}
                height={61}
              />
              <button
                type="button"
                className={styles.bulb}
                title="Updates when the room lights change. Click to check now."
                aria-label={`Room lights are ${bulbOn ? "on" : "off"}. Check again.`}
                onClick={() => send("REQUEST_ROOM_LIGHT_STATE")}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={bulbOn ? undefined : styles.bulbOff}
                  src={`/socket_tools/${bulbOn ? "lightBulbOn" : "lightBulbOff"}.png`}
                  alt=""
                  width={90}
                  height={80}
                />
              </button>
            </div>
            <div className={styles.logHeader}>
              <span>Messages</span>
              <button type="button" aria-pressed={autoScroll} onClick={() => setAutoScroll(!autoScroll)}>
                Auto Scroll {autoScroll ? "On" : "Off"}
              </button>
            </div>
            <div ref={log} className={styles.log} role="log" aria-label="Messages" tabIndex={0}>
              {messages.map(({ id, text }) => <div key={id}>{id}. {text}</div>)}
            </div>
          </section>

          <section className={`${styles.panel} ${styles.boardPanel}`} aria-labelledby="board">
            <h2 id="board">The board</h2>
            <div className={styles.board}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className={roomLight ? undefined : styles.dark}
                src="/socket_tools/board.jpg"
                alt={`ESP8266 board on a breadboard. LED ${led ? "on" : "off"}, buzzer ${buzzing ? "sounding" : "quiet"}.`}
                width={1400}
                height={910}
                draggable={false}
              />
              <span className={`${styles.led} ${led ? styles.on : ""}`} />
              <span className={`${styles.buzzer} ${buzzing ? styles.on : ""}`} />
              <span className={`${styles.push} ${pressed ? styles.on : ""}`} aria-hidden="true" {...boardButton} />
            </div>
            <div className={styles.boardControls}>
              <button type="button" aria-pressed={pressed} {...boardButton}>Hold board button</button>
              <button type="button" onClick={toggleRoomLight}>
                Turn lights {roomLight ? "off" : "on"}
              </button>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
