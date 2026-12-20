package ir.poshtetgarm.poshtetgarm_hybrid

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

/**
 * PG-082 QA: the Bazaar referrer SDK throws IllegalThreadStateException when startConnection runs on the main
 * thread, where a default MethodChannel handler executes. dispatchOffMainThread must never run the SDK call
 * inline in that case, and a non-main caller keeps the inline path.
 */
class InstallReferrerFactoryTest {

    @Test
    fun `a main-thread call is dispatched to the executor, never run inline`() {
        val caller = Thread.currentThread()
        var ranOn: Thread? = null
        val started = CountDownLatch(1)
        val executor = Executor { command ->
            Thread {
                ranOn = Thread.currentThread()
                started.countDown()
                command.run()
            }.start()
        }
        dispatchOffMainThread(isMainThread = true, executor = executor) {
            // Would throw IllegalThreadStateException if this ever ran on the main thread.
        }
        assertNull("block must not run inline on the calling (main) thread", ranOn)
        assertTrue(started.await(5, TimeUnit.SECONDS))
        assertTrue("block must run on the executor thread", ranOn !== caller)
    }

    @Test
    fun `a background call runs inline on the caller thread`() {
        val caller = Thread.currentThread()
        var ranOn: Thread? = null
        val failingExecutor = Executor { throw AssertionError("executor must not be used off the main thread") }
        dispatchOffMainThread(isMainThread = false, executor = failingExecutor) {
            ranOn = Thread.currentThread()
        }
        assertEquals(caller, ranOn)
    }

    @Test
    fun `a throwing block dispatched to the executor does not propagate to the caller`() {
        val executor = Executor { command -> Thread(command).start() }
        // Must return normally even though the block throws on the executor thread.
        dispatchOffMainThread(isMainThread = true, executor = executor) {
            throw IllegalThreadStateException("This function has to call off the main thread.")
        }
    }
}
