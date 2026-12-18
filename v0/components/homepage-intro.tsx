import { APP_STORE_URL } from '@/lib/site-url'

/**
 * Server-rendered first paint for "/". The app decides on the client whether to show
 * the landing page, onboarding or the app, so without this block the raw HTML was a
 * bare spinner (86 characters of text) and crawlers that don't run JavaScript could
 * not tell what CoachRunner is. The visible part is a short splash; the full
 * description is screen-reader-only and matches the landing page the visitor gets
 * after loading. No hooks, so server and first client render are identical.
 */
export function HomepageIntro() {
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="text-center px-6">
        <p className="text-2xl font-semibold text-foreground">CoachRunner</p>
        <p className="mt-2 text-gray-600">A running coach app for iPhone. No watch required.</p>
        <div
          className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mt-6"
          aria-hidden="true"
        />
        <p className="mt-4 text-sm text-gray-500">Loading...</p>
      </div>

      <section className="sr-only" aria-label="About CoachRunner">
        <h1>CoachRunner: a running coach app for iPhone</h1>
        <p>
          CoachRunner is a running coach app for iPhone, for beginner and returning runners. It tells you
          what to run today, adjusts your plan to the runs you actually finish, records runs with your
          phone&apos;s GPS, and explains each run in plain words. No watch required.
        </p>

        <h2>Who it is for</h2>
        <p>
          People who are starting to run, coming back after a break, or training for a first 5K or 10K
          without a coach of their own. It does not replace medical advice.
        </p>

        <h2>What it does</h2>
        <ul>
          <li>Today: your next run, why it fits today, and a route suggestion</li>
          <li>A week-by-week plan that adjusts to the runs you complete</li>
          <li>GPS run recording on your phone, with pause and resume</li>
          <li>A plain-language summary after each run, and route comparisons</li>
          <li>Training chat that knows your plan and recent runs</li>
          <li>Optional Apple Health data for readiness and history</li>
        </ul>

        <h2>How it works</h2>
        <ol>
          <li>Answer a few questions about your running and your week.</li>
          <li>Get a plan with today&apos;s run.</li>
          <li>Record the run with your phone.</li>
          <li>Read the summary. Your plan adjusts to what you did.</li>
        </ol>

        <h2>For running coaches</h2>
        <p>
          Coaches can invite their runners with a code, change their plans, and see the runs they record.
          Runners only need their phone.
        </p>

        <h2>Price</h2>
        <p>Free during early access. The App Store download is free.</p>

        <h2>Questions</h2>
        <h3>Do I need a Garmin or Apple Watch?</h3>
        <p>No. CoachRunner records runs with your iPhone&apos;s GPS. A watch is optional.</p>
        <h3>Is CoachRunner an iPhone app or a website?</h3>
        <p>An iPhone app, available on the App Store. This website describes it.</p>
        <h3>Can my running coach use it with me?</h3>
        <p>Yes. Your coach sends you an invite code, and the plan they set shows up in your app.</p>

        {/* Plain text, not a link: a link here would be focusable while invisible. */}
        <p>Download CoachRunner on the App Store: {APP_STORE_URL}</p>
      </section>
    </div>
  )
}
