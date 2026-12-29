import javax.inject.Inject
import org.gradle.process.ExecOperations

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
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
        // A Firebase app id for crash reports and usage data. Without one the app has neither, and does not ask.
        // It has to be in the project that the server sends notifications with.
        val telemetry = providers.gradleProperty("telemetry").orNull
        buildConfigField("boolean", "TELEMETRY", "${telemetry != null}")
        if (telemetry != null) resValue("string", "google_app_id", telemetry)
        // Which mapping file makes a crash of this build readable.
        resValue("string", "com.google.firebase.crashlytics.mapping_file_id", providers.gradleProperty("mapping").getOrElse("00000000000000000000000000000000"))
    }
    buildFeatures { compose = true; buildConfig = true; resValues = true }
    buildTypes {
        release { isMinifyEnabled = true; isShrinkResources = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt")) }
        // The shrunk app, installable without the release key and with access to a local server.
        create("check") { initWith(getByName("release")); signingConfig = signingConfigs.getByName("debug"); matchingFallbacks += "release" }
    }
    sourceSets["check"].res.directories.add("src/debug/res")
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

/** Texts, colors, icon and map styles, from shared/. */
abstract class Shared : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val sources: ConfigurableFileCollection
    @get:Internal abstract val script: RegularFileProperty
    @get:OutputDirectory abstract val res: DirectoryProperty
    @get:OutputDirectory abstract val assets: DirectoryProperty
    @get:Inject abstract val exec: ExecOperations
    @TaskAction fun run() {
        val out = temporaryDir.apply { deleteRecursively(); mkdirs() }
        exec.exec { commandLine("node", script.get().asFile.path, "android", out.path) }
        for (dir in listOf(res, assets)) dir.get().asFile.let { it.deleteRecursively(); out.resolve(if (dir === res) "res" else "assets").copyRecursively(it) }
    }
}
val shared = tasks.register<Shared>("shared") {
    script = rootProject.file("../shared/build.mjs")
    sources.from(rootProject.fileTree("../shared"), rootProject.file("../public/js/style.js"))
}
androidComponents.onVariants { v ->
    v.sources.res?.addGeneratedSourceDirectory(shared, Shared::res)
    v.sources.assets?.addGeneratedSourceDirectory(shared, Shared::assets)
}
kotlin { jvmToolchain(21) }
dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.media3:media3-transformer:1.11.2") // makes videos small before they are sent
    implementation("androidx.media3:media3-effect:1.11.2")
    implementation("androidx.window:window:1.5.1") // where a folding phone folds
    implementation("com.google.zxing:core:3.6.0") // QR codes
    implementation("com.google.firebase:firebase-messaging:26.0.3")
    implementation("com.google.firebase:firebase-crashlytics:21.1.1")
    implementation("org.maplibre.gl:android-sdk-opengl:13.8.1") // the other build needs Vulkan, which older phones do not have
}
