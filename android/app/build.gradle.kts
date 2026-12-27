plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}
android {
    namespace = "app"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = providers.gradleProperty("appId").getOrElse("org.searchtogether.app")
        minSdk = 28
        targetSdk = 37
        versionCode = providers.gradleProperty("build").getOrElse("1").toInt()
        versionName = "0.1.0"
        // For a local server: adb reverse tcp:8480 tcp:8480
        buildConfigField("String", "SERVER", "\"${providers.gradleProperty("server").getOrElse("http://localhost:8480")}\"")
    }
    buildFeatures { compose = true; buildConfig = true }
    buildTypes {
        release { isMinifyEnabled = true; isShrinkResources = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt")) }
        // The shrunk app, installable without the release key and with access to a local server.
        create("check") { initWith(getByName("release")); signingConfig = signingConfigs.getByName("debug"); matchingFallbacks += "release" }
    }
    sourceSets["main"].assets.directories.add("../../native") // the dictionary and the map styles, shared with iOS
    sourceSets["check"].res.directories.add("src/debug/res")
    androidResources { ignoreAssetsPattern = "!*.mjs" }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}
kotlin { jvmToolchain(21) }
dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("org.maplibre.gl:android-sdk:13.8.1")
}
