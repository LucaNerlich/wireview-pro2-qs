import QtQuick
import Quickshell
import Quickshell.Io
import "Model.js" as Model

// Supervised backend process: prefers the bundled binary and falls back to
// `wireview-pro2-qs` on PATH after repeated spawn failures. Quickshell emits
// no exited signal when spawning fails, so start failure is detected on the
// running true -> false edge without a preceding started signal.
Process {
  id: root

  property string bundledBinary: ""
  property string subcommand: ""
  property int fallbackThreshold: 2
  property int restartDelay: 0
  property bool retrySpawnOnce: false
  property bool fallback: false
  property int failures: 0
  property bool startedOnce: false
  property bool retried: false

  signal lineRead(string line)
  signal processDone(int exitCode)
  signal processSpawnFailed()

  readonly property string binary: fallback ? "wireview-pro2-qs" : bundledBinary
  command: [binary, subcommand]

  function run(sub) {
    subcommand = sub
    retried = false
    startedOnce = false
    running = true
  }

  function start() {
    startedOnce = false
    running = true
  }

  stdout: SplitParser {
    onRead: function(line) { root.lineRead(line) }
  }

  onStarted: {
    startedOnce = true
    failures = 0
  }

  onExited: function(exitCode) {
    root.processDone(exitCode)
    if (root.restartDelay > 0)
      restartTimer.restart()
  }

  onRunningChanged: {
    if (root.running) return
    if (!root.startedOnce) {
      var next = Model.processSpawnFailure({
        failures: root.failures,
        fallback: root.fallback,
        retried: root.retried
      }, root.fallbackThreshold, root.retrySpawnOnce)
      root.failures = next.failures
      root.fallback = next.fallback
      root.retried = next.retried
      if (next.retry) {
        root.running = true
        return
      }
      root.processSpawnFailed()
      if (root.restartDelay > 0)
        restartTimer.restart()
    }
    root.startedOnce = false
  }

  Timer {
    id: restartTimer
    interval: root.restartDelay > 0 ? root.restartDelay : 1
    repeat: false
    onTriggered: root.running = true
  }
}
