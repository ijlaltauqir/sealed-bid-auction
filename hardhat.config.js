import { createRequire } from "node:module";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import networkHelpers from "@nomicfoundation/hardhat-network-helpers";
import nodeTestRunner from "@nomicfoundation/hardhat-node-test-runner";
import { defineConfig } from "hardhat/config";

const require = createRequire(import.meta.url);

export default defineConfig({
  // networkHelpers can move the clock of the private chain. Nobody wants to wait two hours
  // for a test.
  plugins: [hardhatEthers, networkHelpers, nodeTestRunner],
  // The compiler comes from npm, so package-lock.json pins it and everyone uses the same one.
  solidity: { version: "0.8.30", path: require.resolve("solc/soljson.js") },
  // There is no "networks" section on purpose. Hardhat then uses a private chain in memory:
  // no testnet, no keys of your own, no real ETH.
});
