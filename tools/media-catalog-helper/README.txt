Easy Bimmer media catalogue connector 1.0.0

Companion service for easy_bimmer_media. It accepts only status/connect from
the unique MainApp-provisioned UID of that app. All other app UIDs and root
socket clients are rejected. The helper is root only because mgu-updater's
documented source-add operation needs the Store's private rotating secret.
The secret never crosses the helper's application socket and is never logged.

The only permitted source is:
https://raw.githubusercontent.com/DarkMuse1/idrive7-apps-ru/main/community-media/catalog.json

The source is added through the official mgu-updater IPC. No updater settings
are overwritten. There is no source addition at boot, installation, status,
or after the user removes the source. Its persistent storage and future
updates are owned by the Store. This service does not install media apps.

Requires the official mgu-python >=1.0.2 and mgu-updater >=0.8.85. It reads the
root-controlled updater.conf and updater.local.conf for the socket and OAP
registry paths. Untrusted files, ambiguous application UIDs, missing Store,
unreadable source state and offline first connection fail closed.

Socket: /dev/shm/easy-bimmer-catalog/helper.sock (root:tm_oap_app, 0660).
One JSON request per connection: {"op":"status"} or {"op":"connect"}.
Reply: {"ok":bool,"connected":bool,"status":"connected|not_connected|connecting|offline|unavailable|error"}
with an optional fixed message. When persistently registered, status is
connected and sourceStatus is online, offline or unknown. Being registered
does not claim the catalogue has been downloaded or media apps installed.
Peer identity uses Linux SO_PEERCRED.

Ordinary status deadline: 2 seconds. Connect deadline: 18 seconds. Concurrent
connect calls join the in-progress status rather than repeating source-add.
After an uncertain mutation the next request re-reads Store state; it never
blindly repeats a timed-out source-add. A saved but unreachable source stays
connected:true with sourceStatus:offline/unknown, rather than inviting a
duplicate addition. Restarting the car/helper does not forget it.

The service needs no network access and uses only Unix sockets. Removing it
does not remove the Store source or installed media applications and data.
