// Hermes doesn't expose `globalThis.crypto`. Local SQL op ids need
// randomUUID and @cloudflare/ai-chat's nanoid needs getRandomValues
// on every inbound WS frame.
import { installCryptoPolyfill } from "@liaoran/shared/util/crypto-polyfill";
import * as Crypto from "expo-crypto";

installCryptoPolyfill({ getRandomValues: Crypto.getRandomValues });
