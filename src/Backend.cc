#ifdef FS_EVENTS
#include "macos/FSEventsBackend.hh"
#endif
#ifdef WATCHMAN
#include "watchman/WatchmanBackend.hh"
#endif
#ifdef WINDOWS
#include "windows/WindowsBackend.hh"
#endif
#ifdef INOTIFY
#include "linux/InotifyBackend.hh"
#endif
#ifdef KQUEUE
#include "kqueue/KqueueBackend.hh"
#endif
#ifdef __wasm32__
#include "wasm/WasmBackend.hh"
#endif
#include "shared/BruteForceBackend.hh"

#include "Backend.hh"
#include <mutex>
#include <unordered_map>

// The JavaScript thread finds and inserts shared backends (Backend::getShared), and a libuv worker thread and the thread of a
// backend erase them (Backend::unref, Backend::release, Backend::handleError), so every access holds this mutex. A thread that
// holds the mutex of a backend may take this one, and never the reverse.
static std::mutex& getSharedBackendsMutex() {
  static std::mutex* sharedBackendsMutex = new std::mutex();
  return *sharedBackendsMutex;
}

static std::unordered_map<std::string, std::shared_ptr<Backend>>& getSharedBackends() {
  static std::unordered_map<std::string, std::shared_ptr<Backend>>* sharedBackends = 
    new std::unordered_map<std::string, std::shared_ptr<Backend>>();
  return *sharedBackends;
}

std::shared_ptr<Backend> getBackend(std::string backend) {
  // Use FSEvents on macOS by default.
  // Use watchman by default if available on other platforms.
  // Fall back to brute force.
  #ifdef FS_EVENTS
    if (backend == "fs-events" || backend == "default") {
      return std::make_shared<FSEventsBackend>();
    }
  #endif
  #ifdef WATCHMAN
    if ((backend == "watchman" || backend == "default") && WatchmanBackend::checkAvailable()) {
      return std::make_shared<WatchmanBackend>();
    }
  #endif
  #ifdef WINDOWS
    if (backend == "windows" || backend == "default") {
      return std::make_shared<WindowsBackend>();
    }
  #endif
  #ifdef INOTIFY
    if (backend == "inotify" || backend == "default") {
      return std::make_shared<InotifyBackend>();
    }
  #endif
  #ifdef KQUEUE
    if (backend == "kqueue" || backend == "default") {
      return std::make_shared<KqueueBackend>();
    }
  #endif
  #ifdef __wasm32__
    if (backend == "wasm" || backend == "default") {
      return std::make_shared<WasmBackend>();
    }
  #endif
  if (backend == "brute-force" || backend == "default") {
    return std::make_shared<BruteForceBackend>();
  }

  return nullptr;
}

// Each call takes the backend for one runner, which releases it when it ends (Backend::release): a backend leaves the map only
// when no runner holds it and it has no subscription, so a subscribe never takes a backend that an unsubscribe in flight removes,
// and the unsubscribe of its watch finds the same backend.
std::shared_ptr<Backend> Backend::getShared(std::string backend) {
  std::unique_lock<std::mutex> lock(getSharedBackendsMutex());
  auto found = getSharedBackends().find(backend);
  if (found != getSharedBackends().end()) {
    found->second->mUsers++;
    return found->second;
  }

  auto result = getBackend(backend);
  if (!result) {
    lock.unlock();
    return getShared("default");
  }

  result->run();
  result->mUsers++;
  getSharedBackends().emplace(backend, result);
  return result;
}

// The caller holds the mutex of the shared backends.
static void removeShared(Backend *backend) {
  for (auto it = getSharedBackends().begin(); it != getSharedBackends().end(); it++) {
    if (it->second.get() == backend) {
      getSharedBackends().erase(it);
      break;
    }
  }

  // Free up memory.
  if (getSharedBackends().size() == 0) {
    getSharedBackends().rehash(0);
  }
}

void Backend::run() {
  #ifndef __wasm32__
    mThread = std::thread([this] () {
      try {
        start();
      } catch (std::exception &err) {
        handleError(err);
      }
    });

    if (mThread.joinable()) {
      mStartedSignal.wait();
    }
  #else
    try {
      start();
    } catch (std::exception &err) {
      handleError(err);
    }
  #endif
}

void Backend::notifyStarted() {
  mStartedSignal.notify();
}

void Backend::start() {
  notifyStarted();
}

Backend::~Backend() {
  #ifndef __wasm32__
    // Wait for thread to stop
    if (mThread.joinable()) {
      // If the backend is being destroyed from the thread itself, detach, otherwise join.
      if (mThread.get_id() == std::this_thread::get_id()) {
        mThread.detach();
      } else {
        mThread.join();
      }
    }
  #endif
}

void Backend::watch(WatcherRef watcher) {
  {
    std::unique_lock<std::mutex> lock(mMutex);
    auto res = mSubscriptions.find(watcher);
    if (res == mSubscriptions.end()) {
      try {
        this->subscribe(watcher);
        mSubscriptions.insert(watcher);
      } catch (std::exception&) {
        unref();
        throw;
      }
    }
  }

  // A backend that starts a watch on its own thread answers once the watch reports changes. It waits without the mutex, which that
  // thread takes when a watch fails, and a watch that fails to start is removed and its error thrown.
  try {
    this->waitUntilWatching(watcher);
  } catch (std::exception&) {
    unwatch(watcher);
    throw;
  }
}

void Backend::waitUntilWatching(WatcherRef watcher) {}

void Backend::unwatch(WatcherRef watcher) {
  std::unique_lock<std::mutex> lock(mMutex);
  size_t deleted = mSubscriptions.erase(watcher);
  if (deleted > 0) {
    this->unsubscribe(watcher);
    unref();
  }
}

// The caller holds the mutex of this backend.
void Backend::unref() {
  std::unique_lock<std::mutex> lock(getSharedBackendsMutex());
  if (mUsers == 0 && mSubscriptions.size() == 0) {
    removeShared(this);
  }
}

// Ends the use of one runner that took this backend with getShared.
void Backend::release() {
  std::unique_lock<std::mutex> lock(mMutex);
  std::unique_lock<std::mutex> sharedLock(getSharedBackendsMutex());
  mUsers--;
  if (mUsers == 0 && mSubscriptions.size() == 0) {
    removeShared(this);
  }
}

void Backend::handleWatcherError(WatcherError &err) {
  unwatch(err.mWatcher);
  err.mWatcher->notifyError(err);
}

void Backend::handleError(std::exception &err) {
  std::unique_lock<std::mutex> lock(mMutex);
  for (auto it = mSubscriptions.begin(); it != mSubscriptions.end(); it++) {
    (*it)->notifyError(err);
  }

  std::unique_lock<std::mutex> sharedLock(getSharedBackendsMutex());
  removeShared(this);
}
