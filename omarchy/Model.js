// Pure parsing/formatting shared by BarWidget.qml and Panel.qml.
/**
 * Parse a JSON status line into a normalized device status object.
 * @param {*} line - The input containing a JSON-encoded status.
 * @return {Object|null} The normalized status for `live`, `na`, or `off` states, or `null` for invalid input.
 */

function parseLine(line) {
  var text = String(line || "").trim();
  if (text === "") return null;
  var parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;

  var state = String(parsed.state || "");
  if (state !== "live" && state !== "na" && state !== "off") return null;

  var watts = NaN;
  if (state === "live" && typeof parsed.watts === "number" && isFinite(parsed.watts))
    watts = parsed.watts;

  return {
    state: state,
    watts: state === "live" ? watts : NaN,
    appRunning: parsed.appRunning === true,
    sensors: parsed.sensors || null
  };
}

function emptyStatus() {
  return {
    state: "off",
    watts: NaN,
    appRunning: false,
    sensors: null
  };
}

function formatWatts(watts) {
  var number = Number(watts);
  if (!isFinite(number)) return "?";
  // Always one fractional digit so "43" vs "43.2" cannot resize the bar.
  return number.toFixed(1);
}

// Width of "999.9": enough for WireView Pro II draws, padded so 9.5 → 99.5 →
// 600.0 keep a stable bar slot. Figure space (\u2007) is digit-wide even when
// the bar font is proportional.
function labelWatts(watts) {
  return formatWatts(watts).padStart(5, "\u2007");
}

function labelText(status) {
  if (!status) return "\u26A1 \u2026";
  if (status.state === "live") return "\u26A1 " + labelWatts(status.watts) + " W";
  if (status.state === "na") return "\u26A1 " + "\u2014".padStart(5, "\u2007") + " W";
  return "\u26A1 off";
}

/**
 * Builds tooltip text describing the device status, faults, sensor conditions, and app action.
 * @param {Object|null|undefined} status - The parsed device status to describe.
 * @return {string} The formatted tooltip text.
 */
function tooltipText(status) {
  if (!status) return "WireView Pro II";
  var lines = [];
  if (status.state === "live")
    lines.push("WireView Pro II \u2014 " + formatWatts(status.watts) + " W");
  else if (status.state === "na")
    lines.push("WireView Pro II \u2014 no reading");
  else
    lines.push("WireView Pro II \u2014 app not running");

  var faults = namedFaults(status.sensors && status.sensors.faultStatus);
  if (faults.length)
    lines.push("Fault: " + faults.join(", "));

  var stats = pinStats(status.sensors);
  if (stats && stats.warn)
    lines.push("Pin imbalance " + fmt(stats.spreadPct, 0) + "% (pin " + (stats.maxIndex + 1) + ")");

  if (status.sensors && status.sensors.fanDuty !== null && status.sensors.fanDuty !== undefined)
    lines.push("Fan " + fmtFan(status.sensors.fanDuty));

  if (status.state === "off" || !status.appRunning)
    lines.push("Click to start the app");
  else
    lines.push("Click to open the app");
  return lines.join("\n");
}

/**
 * Formats the current device state for display.
 * @param {Object} status - The parsed device status to describe.
 * @return {string} A fault, power, app, or unknown status message.
 */
function stateLine(status) {
  if (!status) return "unknown";
  var alert = faultAlert(status);
  if (alert)
    return "Fault: " + alert.body;
  if (status.state === "live") return "Power draw: " + formatWatts(status.watts) + " W";
  if (status.state === "na") return "App running \u2014 no reading";
  return "App not running";
}

/**
 * Describes the application's current running state.
 * @param {Object} status - The device status used to determine application state.
 * @return {string} "unknown" when status is unavailable, "running" when the application is active, "daemon only" when sensors are available without the application, or "not running" otherwise.
 */
function appLine(status) {
  if (!status) return "unknown";
  if (status.appRunning) return "running";
  if (hasSensors(status)) return "daemon only";
  return "not running";
}

/**
 * Determines whether a status contains a complete hardware-monitoring sensor snapshot.
 * @param {Object} status - The status object to inspect.
 * @return {boolean} `true` if voltage and current sensor arrays are present, `false` otherwise.
 */
function hasSensors(status) {
  var s = status && status.sensors;
  return !!s && typeof s === "object"
    && Array.isArray(s.voltageV) && Array.isArray(s.currentA);
}

/**
 * Determines whether a device status contains an active fault.
 * @param {Object} status - The device status to inspect.
 * @return {boolean} `true` if the status contains a device fault or current imbalance, `false` otherwise.
 */
function hasLiveFault(status) {
  return faultAlert(status) !== null;
}

// High-importance toast for omarchy.notifications (via omarchy-notification-send).
// Live device fault bits, plus the firmware v03 pin-imbalance heuristic when
/**
 * Creates a notification payload for device faults or current imbalance.
 * @param {Object} status - The device status containing sensor data.
 * @return {Object|null} A fault notification payload, or `null` when no fault is detected.
 */
function faultAlert(status) {
  var sensors = status && status.sensors;
  var names = namedFaults(sensors && sensors.faultStatus);
  var stats = pinStats(sensors);
  if (stats && stats.warn && names.indexOf("Current Imbalance") === -1)
    names = names.concat(["Current Imbalance"]);
  if (!names.length) return null;

  var body = names.join(", ");
  if (stats && stats.warn)
    body += " — pin " + (stats.maxIndex + 1) + " at " + fmt(stats.maxA, 1) + " A";

  var baseKey = names.join("|");
  return {
    // The hot-pin index is part of the key so that a moved hotspot (e.g.
    // pin 1 -> pin 3) re-notifies once instead of being swallowed as an
    // unchanged "Current Imbalance" alert.
    key: baseKey + (stats && stats.warn ? "@" + stats.maxIndex : ""),
    baseKey: baseKey,
    imbalanceOnly: names.every(function(name) { return name === "Current Imbalance"; }),
    headline: "WireView Pro II fault",
    body: body
  };
}

// Argv for `omarchy-notification-send`. Critical urgency stays on screen
/**
 * Builds notification command arguments for a WireView Pro II alert.
 * @param {Object|null|undefined} alert - Alert containing optional headline and body text.
 * @returns {string[]} The notification command arguments, or an empty array when no alert is provided.
 */
function notifyCommand(alert) {
  if (!alert) return [];
  return [
    "omarchy-notification-send",
    "-u", "critical",
    "-g", "\u26A1",
    "--exec", "omarchy-shell shell summon luca.wireview-pro2 '{}'",
    String(alert.headline || "WireView Pro II fault"),
    String(alert.body || "")
  ];
}

/**
 * Formats a value to the specified number of decimal places.
 * @param {*} value - The value to format.
 * @param {number} digits - The number of decimal places.
 * @return {string} The rounded value as text, or "—" for missing or invalid values.
 */
function fmt(value, digits) {
  if (value === null || value === undefined) return "\u2014";
  var n = Number(value);
  if (!isFinite(n)) return "\u2014";
  var factor = Math.pow(10, digits || 0);
  return String(Math.round(n * factor) / factor);
}

/**
 * Formats a temperature value in degrees Celsius.
 * @param {*} c - The temperature value to format.
 * @return {string} The formatted temperature, or an em dash for missing or invalid values.
 */
function fmtTemp(c) {
  if (c === null || c === undefined) return "\u2014";
  var n = Number(c);
  if (!isFinite(n)) return "\u2014";
  return fmt(n, 1) + " \u00B0C";
}

/**
 * Formats a fan duty value as a rounded percentage.
 * @param {*} duty - The fan duty value to format.
 * @return {string} The rounded duty percentage, or "—" when the value is missing or invalid.
 */
function fmtFan(duty) {
  if (duty === null || duty === undefined) return "\u2014";
  var n = Number(duty);
  if (!isFinite(n)) return "\u2014";
  return String(Math.round(n)) + " %";
}

/**
 * Formats fault bits as a hexadecimal value.
 * @param {*} bits - The fault bit value to format.
 * @return {string} The uppercase hexadecimal fault value, or `none` when the value is missing, invalid, or zero.
 */
function fmtFault(bits) {
  if (bits === null || bits === undefined) return "none";
  var n = Number(bits);
  if (!isFinite(n) || n === 0) return "none";
  return "0x" + n.toString(16).toUpperCase().padStart(4, "0");
}

// Bit names match WireViewPro2Device.FAULT in wireview-linux
// (1 << enum value). Unknown bits keep their hex remainder.
var FAULT_NAMES = [
  { bit: 0, name: "Chip Over-Temp" },
  { bit: 1, name: "Sensor Over-Temp" },
  { bit: 2, name: "Over-Current" },
  { bit: 3, name: "Wire Over-Current" },
  { bit: 4, name: "Over-Power" },
  { bit: 5, name: "Current Imbalance" }
];

/**
 * Decodes fault bits into their named faults and hexadecimal representations.
 * @param {*} bits - The fault bitmask to decode.
 * @return {string[]} The names of known faults and hexadecimal values for unknown bits.
 */
function namedFaults(bits) {
  var n = Number(bits);
  if (!isFinite(n) || n === 0) return [];
  var names = [];
  var known = 0;
  for (var i = 0; i < FAULT_NAMES.length; i++) {
    var mask = 1 << FAULT_NAMES[i].bit;
    known |= mask;
    if (n & mask) names.push(FAULT_NAMES[i].name);
  }
  var extra = n & ~known;
  if (extra) names.push(fmtFault(extra));
  return names;
}

/**
 * Formats fault bit values as a comma-separated list of fault names.
 * @param {number} bits - The fault bit values to format.
 * @return {string} The fault names, or `none` when no faults are present.
 */
function fmtFaultNames(bits) {
  var names = namedFaults(bits);
  if (names.length === 0) return "none";
  return names.join(", ");
}

// Firmware v03 imbalance alarm: a pin at >= 6 A and (max-min)/max > 40%.
var IMBALANCE_MIN_A = 6;
var IMBALANCE_SPREAD_PCT = 40;
// FAULT_NAMES bit 5: firmware-reported Current Imbalance.
var IMBALANCE_FAULT_BIT = 1 << 5;

/**
 * Calculates current statistics and identifies significant imbalance across sensor pins.
 * @param {Object} sensors - Sensor data containing a `currentA` array.
 * @returns {Object|null} Current extrema, their indices, percentage spread, and imbalance status, or `null` when no finite current values are available.
 */
function pinStats(sensors) {
  if (!sensors || !Array.isArray(sensors.currentA) || sensors.currentA.length === 0)
    return null;
  var currents = sensors.currentA;
  var maxI = -Infinity;
  var minI = Infinity;
  var maxIndex = 0;
  var minIndex = 0;
  for (var i = 0; i < currents.length; i++) {
    var a = Number(currents[i]);
    if (!isFinite(a)) continue;
    if (a > maxI) { maxI = a; maxIndex = i; }
    if (a < minI) { minI = a; minIndex = i; }
  }
  if (!isFinite(maxI) || !isFinite(minI)) return null;
  var spreadPct = maxI > 0 ? ((maxI - minI) / maxI) * 100 : 0;
  return {
    maxIndex: maxIndex,
    minIndex: minIndex,
    maxA: maxI,
    minA: minI,
    spreadPct: spreadPct,
    warn: maxI >= IMBALANCE_MIN_A && spreadPct > IMBALANCE_SPREAD_PCT
  };
}

/**
 * Determines whether the current status shows a current-imbalance condition,
 * either via the firmware alarm bit or the computed per-pin heuristic.
 * @param {Object|null|undefined} status - The parsed device status to inspect.
 * @return {boolean} `true` when an imbalance is present, `false` otherwise.
 */
function imbalancePresent(status) {
  var sensors = status && status.sensors;
  var bits = Number(sensors && sensors.faultStatus);
  if (isFinite(bits) && (bits & IMBALANCE_FAULT_BIT)) return true;
  var stats = pinStats(sensors);
  return !!(stats && stats.warn);
}

/**
 * Determines whether every fault in an alert belongs to the Current Imbalance
 * family, so persistence gating applies; alerts that carry any other fault
 * name are urgent regardless of the imbalance window.
 * @param {Object|null|undefined} alert - The alert payload with a `key`.
 * @return {boolean} `true` when the alert is solely a Current Imbalance, `false` otherwise.
 */
function isImbalanceOnlyAlert(alert) {
  return !!(alert && alert.imbalanceOnly);
}

/**
 * Determines the power for a sensor pin.
 * @param {Object} sensors - Sensor readings, optionally including supplied per-pin power.
 * @param {number} index - The pin index.
 * @return {number} The supplied or calculated power in watts, or `NaN` when the readings are unavailable or invalid.
 */
function pinPower(sensors, index) {
  if (sensors && Array.isArray(sensors.powerW) && index < sensors.powerW.length)
    return sensors.powerW[index];
  if (!sensors || !Array.isArray(sensors.voltageV) || !Array.isArray(sensors.currentA))
    return NaN;
  var v = Number(sensors.voltageV[index]);
  var a = Number(sensors.currentA[index]);
  if (!isFinite(v) || !isFinite(a)) return NaN;
  return v * a;
}

/**
 * Describes the current spread across sensor pins and identifies the highest-current pin.
 * @param {Object} sensors - Sensor readings containing pin current data.
 * @return {string} An imbalance or spread description, or an empty string when pin statistics are unavailable.
 */
function imbalanceLine(sensors) {
  var stats = pinStats(sensors);
  if (!stats) return "";
  var pin = String(stats.maxIndex + 1);
  var pct = fmt(stats.spreadPct, 0);
  if (stats.warn) return "Imbalance " + pct + "% \u2014 pin " + pin + " hottest";
  return "Spread " + pct + "% \u2014 pin " + pin + " highest";
}

/**
 * Identifies whether a pin is the hottest pin during a current imbalance.
 * @param {*} sensors - The sensor data containing pin-current readings.
 * @param {number} index - The pin index to check.
 * @return {boolean} `true` if the pin is the highest-current pin during an imbalance warning, `false` otherwise.
 */
function pinIsHot(sensors, index) {
  var stats = pinStats(sensors);
  return !!(stats && stats.warn && index === stats.maxIndex);
}

/**
 * Computes the next notification state based on current status and state machine parameters.
 * This is the testable core of BarWidget.maybeNotify().
 * @param {Object} status - The current device status.
 * @param {Object} state - Current notification state with { lastFaultKey, faultFreeStreak, lastNotifyAt, imbalanceStreak }.
 * @param {number} faultClearStreak - Number of consecutive clear readings required before re-notifying for the same fault.
 * @param {number} notifyCooldownMs - Minimum milliseconds between notifications.
 * @param {number} nowMs - Current timestamp in milliseconds.
 * @param {number} [imbalanceConfirmStreak] - Consecutive imbalance readings required before an imbalance-only alert may notify (default 1 = notify on first sight).
 * @returns {Object} New state with { lastFaultKey, faultFreeStreak, lastNotifyAt, imbalanceStreak, shouldNotify, alert }.
 */
function emptyNotifyState() {
  return {
    lastFaultKey: "",
    lastBaseKey: "",
    faultFreeStreak: 0,
    lastNotifyAt: 0,
    imbalanceStreak: 0
  };
}

function computeNotifyState(status, state, faultClearStreak, notifyCooldownMs, nowMs, imbalanceConfirmStreak) {
  var alert = faultAlert(status);
  var confirmStreak = Math.max(1, Math.floor(Number(imbalanceConfirmStreak) || 1));
  var newState = {
    lastFaultKey: state.lastFaultKey || "",
    lastBaseKey: state.lastBaseKey !== undefined
      ? state.lastBaseKey
      : String(state.lastFaultKey || "").split("@")[0],
    faultFreeStreak: state.faultFreeStreak,
    lastNotifyAt: state.lastNotifyAt,
    imbalanceStreak: 0,
    shouldNotify: false,
    alert: null
  };

  if (!alert) {
    newState.faultFreeStreak = state.faultFreeStreak + 1;
    if (newState.faultFreeStreak >= faultClearStreak) {
      newState.lastFaultKey = "";
      newState.lastBaseKey = "";
    }
    return newState;
  }

  // An imbalance seen this reading extends the persistence window; any other
  // reading resets it. (imbalancePresent implies alert exists, so this runs
  // only on the alert path.)
  newState.imbalanceStreak = imbalancePresent(status) ? (Number(state.imbalanceStreak) || 0) + 1 : 0;

  // A solely-imbalance alert must persist across consecutive readings before
  // it becomes actionable; while pending, cooldown/key state stays untouched.
  if (newState.imbalanceStreak < confirmStreak && isImbalanceOnlyAlert(alert)) {
    return newState;
  }

  newState.faultFreeStreak = 0;
  var key = String(alert.key);
  if (key === state.lastFaultKey) {
    return newState;
  }

  // A genuinely new fault family is urgent news and bypasses the cooldown;
  // only the very first notification ever (and a moved hot pin within one
  // family) must wait it out.
  var base = String(alert.baseKey || key);
  var lastBase = newState.lastBaseKey;
  if (state.lastNotifyAt > 0 && lastBase !== "" && base !== lastBase) {
    newState.lastFaultKey = key;
    newState.lastBaseKey = base;
    newState.lastNotifyAt = nowMs;
    newState.shouldNotify = true;
    newState.alert = alert;
    return newState;
  }

  if (state.lastNotifyAt > 0 && nowMs - state.lastNotifyAt < notifyCooldownMs) {
    return newState;
  }

  newState.lastFaultKey = key;
  newState.lastBaseKey = base;
  newState.lastNotifyAt = nowMs;
  newState.shouldNotify = true;
  newState.alert = alert;
  return newState;
}

function processSpawnFailure(state, threshold, retrySpawnOnce) {
  var failures = Number(state.failures) || 0;
  var fallback = state.fallback === true;
  var retried = state.retried === true;
  if (retrySpawnOnce && !retried) {
    return {
      failures: failures,
      fallback: fallback,
      retried: true,
      retry: true,
      spawnFailed: false,
      flipped: false
    };
  }
  failures += 1;
  var flipped = false;
  if (failures >= threshold) {
    failures = 0;
    fallback = !fallback;
    flipped = true;
  }
  return {
    failures: failures,
    fallback: fallback,
    retried: false,
    retry: false,
    spawnFailed: true,
    flipped: flipped
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseLine, emptyStatus, formatWatts, labelWatts, labelText, tooltipText, stateLine, appLine,
    hasSensors, hasLiveFault, fmt, fmtTemp, fmtFan, fmtFault, fmtFaultNames,
    namedFaults, pinStats, pinPower, imbalanceLine, pinIsHot,
    faultAlert, notifyCommand, emptyNotifyState, computeNotifyState, processSpawnFailure,
    imbalancePresent, isImbalanceOnlyAlert
  };
}
