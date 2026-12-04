# Changelog

## 0.2.0

- Earthquake watch: reads AFAD and Kandilli every 30 to 60 seconds and tells Home Assistant
  about quakes felt at the home (event `evra_earthquake`, `sensor.evra_quake_watch`), for
  Evra's earthquake mode. Option `earthquake_watch` turns it off.
- The add-on now uses Home Assistant's API (`homeassistant_api`) for that.

## 0.1.1

- Cameras: live view, turning, photos and recordings on the Pi's SSD, several cameras.
- Camera notifications in detail (Notifications → Cameras): what, when, how often, with a picture.
- Motion events for Tapo cameras through ONVIF ("Connect motion detection"), and motion tracking.

## 0.1.0

- First version: serves the Evra app on port 8099 and in Home Assistant's sidebar.
- Phones and wall panels connect to this Home Assistant without setup.
- Open screens reload by themselves after an update, when nobody is using them.
- Security headers, including a Content Security Policy that only lets Evra's own scripts run.
- Phones re-register for notifications each time Evra opens, so alerts keep arriving.
