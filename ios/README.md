# iOS app

Swift and SwiftUI, iOS 17 or later. `Core` holds everything that can be tested without a phone.

    cd Core && swift test                                     # tests, including test/vectors/geo.json
    xcodegen generate && open SearchTogether.xcodeproj        # uses http://localhost:8480

The server is the build setting `SERVER`, written as `https:/$()/example.org`, because `//` starts a comment there.
Texts, colors, icon and map styles come from `shared/`, with every build. Node is needed for that.
