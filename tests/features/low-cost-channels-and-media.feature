@v12 @spec
Feature: Low-cost identity, communication, media and local discovery controls
  MentorPool keeps the in-product experience available when a paid transport is disabled, and every optional capability follows the same master, audience and per-user release model.

  @p0 @security @regression
  Scenario: The master switch overrides audience and user settings
    Given a capability is enabled for learners and forced on for one learner
    When a platform administrator turns its master switch off
    Then the capability is unavailable to that learner
    And the audit history records the administrator and reason

  @p1 @regression
  Scenario: An operator stages audience settings before global activation
    Given a capability master switch is off
    When the operator configures learner, Learning Partner and anonymous audience states
    Then those settings are saved without making the capability available
    And they take effect only after the master switch is enabled

  @p1 @regression
  Scenario: Outlook users can choose Microsoft sign-in
    Given Microsoft OAuth is configured in Supabase
    And the Microsoft login feature is enabled for anonymous users
    When a visitor chooses Microsoft or Outlook sign-in
    Then the browser starts the Supabase Azure OAuth flow
    And the callback applies the same account and role rules as other sign-in methods

  @p1 @regression
  Scenario: Disabled paid notification channels fall back to the in-product inbox
    Given a recipient has email and WhatsApp delivery disabled by their effective feature settings
    When MentorPool creates a transactional notification for that recipient
    Then the durable in-product notification remains available
    And the business transaction does not fail because an external message was not sent

  @p1 @security @regression
  Scenario: FormSubmit is only an emergency anonymous contact fallback
    Given the native support request failed
    And the FormSubmit fallback feature is enabled
    When an anonymous visitor submits a general support message without sensitive data
    Then only the name, reply email, category, subject and message are sent to the allowlisted HTTPS endpoint
    And no account, class, order, payment, credential or one-time-code context is sent

  @p0 @cost @regression
  Scenario: The database budget is checked before a metered media token is issued
    Given a learner is authorised to join an open RealtimeKit class
    When the learner requests video and audio
    Then MentorPool reserves the configured full-session participant cost before requesting the provider token
    And a reconnect reuses the same reservation instead of charging the allowance twice

  @p0 @cost @regression
  Scenario: Media degrades from video to audio to text at the configured ceiling
    Given the monthly video soft limit has been reached
    When an authorised learner joins a live class
    Then MentorPool offers the audio-only preset when audio budget remains
    And it preserves the in-product text room when the hard media ceiling is reached

  @p1 @privacy @regression
  Scenario: Nearby discovery is optional and coarse for both sides
    Given a learner has not opted into Learning Circles
    And a verified Learning Partner has not enabled local demand discovery
    Then neither person appears in a nearby-learning result
    When both independently opt in with compatible city, topic, language and delivery mode
    Then the learner sees only consented learning-purpose matches
    And the Learning Partner sees only demand bands and public-venue opportunities without learner identity, GPS or exact counts

  @p1 @cost @regression
  Scenario: A learner low-bandwidth preference can only reduce media capability
    Given live video, audio and low-bandwidth mode are enabled for the learner
    When the learner chooses the audio-first preference
    Then a video-capable room is requested as audio-only for that learner
    And the preference cannot enable video, audio or a provider that an effective feature flag disabled

  @p0 @security @regression
  Scenario: Provider participant mappings are service-only
    Given a RealtimeKit participant mapping exists for an authorised class member
    When an ordinary browser database client attempts to read or change the mapping directly
    Then row-level security refuses the request
    And only a server-side service boundary may resolve or persist the provider participant reference

  @p0 @privacy @regression
  Scenario: Automatic provider selection never falls through to an unconfigured public room
    Given the preferred metered providers are unavailable
    And no private Jitsi host is configured
    When MentorPool opens a live class in automatic provider mode
    Then it uses the private in-product text room
    And it does not silently create a meeting on a public Jitsi host

  @p1 @release @regression
  Scenario: A connected feature flag must be used by production source
    Given a feature is marked connected in the release catalogue
    When the release verification scans production TypeScript and TSX files
    Then at least one runtime path must evaluate that feature key
    And metadata-only or invariant controls must be marked not connected instead of presenting a working switch
