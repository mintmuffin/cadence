-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod

# Keep Capacitor plugin methods & Cadence native bridge
-keep class app.cadence.studio.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}

# Java serialization
-keepclassmembers class * implements java.io.Serializable {
    static final long serialVersionUID;
    !static !transient <fields>;
    private void writeObject(java.io.ObjectOutputStream);
    private void readObject(java.io.ObjectInputStream);
}

# youtubedl-android 0.18.1 (CRITICAL: commons-compress ExtraFieldUtils reflection!)
-keep class com.yausername.youtubedl_android.** { *; }
-keep class com.yausername.youtubedl_common.** { *; }
-keep class org.apache.commons.compress.** { *; }
-keep class org.apache.commons.io.** { *; }
-keep class com.fasterxml.jackson.** { *; }
-dontwarn com.fasterxml.jackson.**
-dontwarn org.apache.commons.compress.**
-dontwarn org.apache.commons.io.**

# ONNX Runtime Android
-keep class ai.onnxruntime.** { *; }
-dontwarn ai.onnxruntime.**

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**

# Kuromoji IPADIC (built-in offline Japanese kanji tokenizer)
-keep class com.atilika.kuromoji.** { *; }
-dontwarn com.atilika.kuromoji.**
