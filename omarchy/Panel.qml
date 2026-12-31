import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui
import "Model.js" as Model

// Native Quattro popup for the WireView widget: current status plus app
// actions. State flows in from BarWidget.qml (fed by the Rust watch stream).
Panel {
  id: root
  moduleName: "io.github.lucanerlich.wireview-pro2"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null
  // The bar tracks the widget mounted in its slot — BarWidget.qml — not this
  // nested panel, so everything the bar identifies a panel by must be that
  // widget (same pattern as the built-in clock panel).
  readonly property var barIdentity: hostWidget || root
  readonly property var watcher: hostWidget || root
  readonly property bool hasWatcher: watcher !== null && watcher !== root

  readonly property color foreground: bar ? bar.foreground : Color.foreground
  readonly property color urgent: bar ? bar.urgent : Color.urgent
  readonly property color dim: Qt.darker(foreground, 1.4)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family

  readonly property var status: hasWatcher && watcher.status ? watcher.status : Model.emptyStatus()
  readonly property string stateLine: Model.stateLine(status)
  readonly property string heroMeta: hasLiveFault ? stateLine : Model.appLine(status)
  readonly property bool hasSensors: Model.hasSensors(status)
  readonly property bool hasLiveFault: Model.hasLiveFault(status)

  function runAction(action) {
    if (!hasWatcher || typeof watcher.runAction !== "function") return
    watcher.runAction(action)
    root.close()
  }

  // The base Panel passes `root` (this Panel) to bar.switchPanelFrom, which
  // only matches slot.activeItem — the BarWidget. Route through barIdentity
  // so Tab actually moves to the neighboring bar panel.
  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(320))
    contentHeight: panel.fittedContentHeight(column.implicitHeight, Style.space(520))

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onCloseRequested: root.close()
      onActivateRequested: root.runAction("open")
      onTabRequested: function(direction) { root.switchPanel(direction) }
    }

    Column {
      id: column
      width: parent.width
      spacing: Style.spacing.xxl

      PanelHero {
        width: parent.width
        title: "WireView Pro II"
        meta: root.heroMeta
        foreground: root.foreground
        fontFamily: root.fontFamily

        iconComponent: Component {
          Text {
            text: "\u26A1"
            textFormat: Text.PlainText
            color: root.status.state === "live" && !root.hasLiveFault ? root.foreground : root.urgent
            font.family: root.fontFamily
            font.pixelSize: Style.font.display
          }
        }

        trailingControl: Component {
          Row {
            spacing: Style.spacing.controlGap

            PanelActionButton {
              iconText: "\uF455"
              tooltipText: "Open app window"
              foreground: root.foreground
              fontFamily: root.fontFamily
              onClicked: root.runAction("open")
            }

            PanelActionButton {
              iconText: "\uF4AD"
              tooltipText: "Restart app"
              visible: root.status.appRunning
              foreground: root.foreground
              fontFamily: root.fontFamily
              onClicked: root.runAction("restart")
            }

            PanelActionButton {
              iconText: "\uF4C5"
              tooltipText: "Quit app"
              visible: root.status.appRunning
              foreground: root.urgent
              fontFamily: root.fontFamily
              onClicked: root.runAction("quit")
            }
          }
        }
      }

      PanelSeparator {
        width: parent.width
        foreground: root.foreground
      }

      Column {
        width: parent.width
        spacing: Style.spacing.labelGap

        Text {
          text: "Power draw"
          textFormat: Text.PlainText
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }

        Text {
          text: root.status.state === "live" ? Model.formatWatts(root.status.watts) + " W" : "\u2014"
          textFormat: Text.PlainText
          color: root.hasLiveFault ? root.urgent
            : (root.status.state === "live" ? root.foreground : root.dim)
          font.family: root.fontFamily
          font.pixelSize: Style.font.display
          font.bold: true
        }
      }

      Loader {
        width: parent.width
        active: root.hasSensors
        visible: root.hasSensors
        sourceComponent: sensorsSection
      }
    }
  }

  Component {
    id: sensorsSection

    Column {
      id: sensorsColumn
      width: parent.width
      spacing: Style.spacing.xxl
      readonly property var pinInfo: Model.pinStats(root.status.sensors)

      PanelSeparator {
        width: parent.width
        foreground: root.foreground
      }

      PanelSectionHeader {
        text: "Sensors"
        foreground: root.foreground
        fontFamily: root.fontFamily
      }

      Grid {
        id: metricsGrid
        width: parent.width
        columns: 2
        columnSpacing: Style.spacing.xxl
        rowSpacing: Style.spacing.xxl

        Metric {
          width: (metricsGrid.width - metricsGrid.columnSpacing) / 2
          label: "Total current"
          value: Model.fmt(root.status.sensors.sumCurrentA, 2) + " A"
        }

        Metric {
          width: (metricsGrid.width - metricsGrid.columnSpacing) / 2
          label: "PSU rating"
          value: Model.fmt(root.status.sensors.psuCapW, 0) + " W"
        }

        Metric {
          width: (metricsGrid.width - metricsGrid.columnSpacing) / 2
          label: "Fan"
          value: Model.fmtFan(root.status.sensors.fanDuty)
        }

        Metric {
          width: (metricsGrid.width - metricsGrid.columnSpacing) / 2
          label: "Avg voltage"
          value: Model.fmt(root.status.sensors.voltageAvgV, 3) + " V"
        }
      }

      Grid {
        id: temperatureGrid
        width: parent.width
        columns: 4
        columnSpacing: Style.spacing.rowGap
        rowSpacing: Style.spacing.rowGap

        Metric {
          width: (temperatureGrid.width - temperatureGrid.columnSpacing * 3) / 4
          label: "Temp in"
          value: Model.fmtTemp(root.status.sensors.tempInC)
        }

        Metric {
          width: (temperatureGrid.width - temperatureGrid.columnSpacing * 3) / 4
          label: "Temp out"
          value: Model.fmtTemp(root.status.sensors.tempOutC)
        }

        Metric {
          width: (temperatureGrid.width - temperatureGrid.columnSpacing * 3) / 4
          label: "Ext 1"
          value: Model.fmtTemp(root.status.sensors.ext1C)
        }

        Metric {
          width: (temperatureGrid.width - temperatureGrid.columnSpacing * 3) / 4
          label: "Ext 2"
          value: Model.fmtTemp(root.status.sensors.ext2C)
        }
      }

      Grid {
        id: faultGrid
        width: parent.width
        columns: 2
        columnSpacing: Style.spacing.xxl
        rowSpacing: Style.spacing.xxl

        Metric {
          width: (faultGrid.width - faultGrid.columnSpacing) / 2
          label: "Fault status"
          value: Model.fmtFaultNames(root.status.sensors.faultStatus)
          valueColor: root.status.sensors.faultStatus ? root.urgent : root.dim
          detail: root.status.sensors.faultStatus ? Model.fmtFault(root.status.sensors.faultStatus) : ""
          wrapValue: true
        }

        Metric {
          width: (faultGrid.width - faultGrid.columnSpacing) / 2
          label: "Fault log"
          value: Model.fmtFaultNames(root.status.sensors.faultLog)
          valueColor: root.status.sensors.faultLog ? root.urgent : root.dim
          detail: root.status.sensors.faultLog ? Model.fmtFault(root.status.sensors.faultLog) : ""
          wrapValue: true
        }
      }

      PanelSeparator {
        width: parent.width
        foreground: root.foreground
      }

      Column {
        width: parent.width
        spacing: Style.spacing.rowGap

        PanelSectionHeader {
          text: "12VHPWR pins"
          foreground: root.foreground
          fontFamily: root.fontFamily
        }

        Text {
          text: Model.imbalanceLine(root.status.sensors)
          textFormat: Text.PlainText
          color: sensorsColumn.pinInfo && sensorsColumn.pinInfo.warn ? root.urgent : root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }

        Column {
          id: pinTable
          width: parent.width
          spacing: Style.spacing.rowGap

          readonly property real pinWidth: Style.space(48)
          readonly property real valueWidth: Math.max(0, (width - pinWidth - Style.spacing.rowGap * 3) / 3)

          Row {
            width: pinTable.width
            spacing: Style.spacing.rowGap

            Text {
              width: pinTable.pinWidth
              text: "Pin"
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }

            Text {
              width: pinTable.valueWidth
              text: "Volts"
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              horizontalAlignment: Text.AlignRight
            }

            Text {
              width: pinTable.valueWidth
              text: "Amps"
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              horizontalAlignment: Text.AlignRight
            }

            Text {
              width: pinTable.valueWidth
              text: "Watts"
              textFormat: Text.PlainText
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              horizontalAlignment: Text.AlignRight
            }
          }

          Repeater {
            model: 6

            delegate: Row {
              width: pinTable.width
              spacing: Style.spacing.rowGap

              readonly property color pinColor: Model.pinIsHot(root.status.sensors, index)
                ? root.urgent : root.foreground

              Text {
                width: pinTable.pinWidth
                text: "Pin " + (index + 1)
                textFormat: Text.PlainText
                color: parent.pinColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
              }

              Text {
                width: pinTable.valueWidth
                text: Model.fmt(root.status.sensors.voltageV[index], 3)
                textFormat: Text.PlainText
                color: parent.pinColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                horizontalAlignment: Text.AlignRight
              }

              Text {
                width: pinTable.valueWidth
                text: Model.fmt(root.status.sensors.currentA[index], 3)
                textFormat: Text.PlainText
                color: parent.pinColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                horizontalAlignment: Text.AlignRight
              }

              Text {
                width: pinTable.valueWidth
                text: Model.fmt(Model.pinPower(root.status.sensors, index), 1)
                textFormat: Text.PlainText
                color: parent.pinColor
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                horizontalAlignment: Text.AlignRight
              }
            }
          }
        }
      }
    }
  }

  component Metric: Column {
    id: metric

    property string label: ""
    property string value: ""
    property string detail: ""
    property color valueColor: root.foreground
    property bool wrapValue: false

    spacing: Style.spacing.labelGap

    Text {
      width: parent.width
      text: metric.label
      textFormat: Text.PlainText
      color: root.dim
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
    }

    Text {
      width: parent.width
      text: metric.value
      textFormat: Text.PlainText
      color: metric.valueColor
      font.family: root.fontFamily
      font.pixelSize: Style.font.subtitle
      font.bold: true
      wrapMode: metric.wrapValue ? Text.WordWrap : Text.NoWrap
      elide: metric.wrapValue ? Text.ElideNone : Text.ElideRight
    }

    Text {
      visible: metric.detail !== ""
      width: parent.width
      text: metric.detail
      textFormat: Text.PlainText
      color: root.dim
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
    }
  }
}
