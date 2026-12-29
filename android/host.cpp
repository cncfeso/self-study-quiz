#include <jni.h>
#include <cstdlib>
#include <cstring>
#include <unistd.h>
#include <string>
#include <vector>
#include <android/log.h>

namespace node { int Start(int argc, char *argv[]); }

static std::string text(JNIEnv *env, jstring value) {
    const char *ptr = env->GetStringUTFChars(value, nullptr);
    std::string result(ptr);
    env->ReleaseStringUTFChars(value, ptr);
    return result;
}

extern "C" JNIEXPORT jint JNICALL
Java_com_cncfeso_selfstudyquiz_LearningHost_run(JNIEnv *env, jclass, jstring directory,
                                                jstring dataDir, jstring cacheDir) {
    const std::string root = text(env, directory);
    const std::string data = text(env, dataDir);
    const std::string cache = text(env, cacheDir);
    if (chdir(root.c_str()) != 0) return -1;
    setenv("QUIZ_NATIVE", "1", 1);
    setenv("QUIZ_PORT", "0", 1);
    setenv("QUIZ_DATA_DIR", data.c_str(), 1);
    setenv("HOME", data.c_str(), 1);
    setenv("TMPDIR", cache.c_str(), 1);
    setenv("NODE_ENV", "production", 1);
    // libuv requires writable, contiguous argument storage.
    const std::string entry = root + "/bootstrap.cjs";
    std::vector<char> buffer(5 + entry.size() + 1);
    memcpy(buffer.data(), "node", 5);
    memcpy(buffer.data() + 5, entry.c_str(), entry.size() + 1);
    char *args[] = {buffer.data(), buffer.data() + 5, nullptr};
    return node::Start(2, args);
}
