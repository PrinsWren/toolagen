plugins {
  alias(libs.plugins.android.application)
}

val syncWebAssets by tasks.registering(Sync::class) {
  from(rootProject.projectDir.parentFile) {
    include("index.html")
    include("css/**")
    include("js/**")
    include("tools/**")
    include("assets/**")
  }
  into(layout.projectDirectory.dir("src/main/assets/www"))
}

android {
  namespace = "io.github.prinswren.toolagen"
  compileSdk = 35

  defaultConfig {
    applicationId = "io.github.prinswren.toolagen"
    minSdk = 26
    targetSdk = 35
    versionCode = 1
    versionName = "1.0.0"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
  }

  buildFeatures {
    aidl = false
    buildConfig = false
    compose = false
    shaders = false
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
  }
}

kotlin {
  jvmToolchain(21)
}

tasks.named("preBuild") {
  dependsOn(syncWebAssets)
}

dependencies {
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.activity.ktx)
  implementation(libs.androidx.webkit)
  implementation(libs.androidx.work.runtime.ktx)
}
