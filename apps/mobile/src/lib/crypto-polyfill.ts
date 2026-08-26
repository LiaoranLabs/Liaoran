


import { installCryptoPolyfill } from "@liaoran/shared/util/crypto-polyfill";
import * as Crypto from "expo-crypto";

installCryptoPolyfill({ getRandomValues: Crypto.getRandomValues });
