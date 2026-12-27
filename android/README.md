# Android app

Kotlin and Jetpack Compose, no Google Play services. `core` holds everything that can be tested without a phone.

    ./gradlew :core:test                                      # tests, including test/vectors/geo.json
    adb reverse tcp:8480 tcp:8480                             # the phone reaches the server on this computer
    ./gradlew :app:installDebug                               # uses http://localhost:8480
    ./gradlew :app:assembleRelease -Pserver=https://example.org

Needs JDK 21 and the Android SDK (`ANDROID_HOME`). `check` is the shrunk release app, installable without the release key.
The texts and map styles come from `native/`; run `node native/assets.mjs` after changing them.
