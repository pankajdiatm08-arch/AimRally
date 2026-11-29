@v10
Feature: Vocational and gig-worker readiness tracks
  The platform can host practical readiness learning while remaining explicit
  that it does not issue statutory trade licences or guarantee employment.

  @p1 @regression @db
  Scenario: One release switch controls all starter vocational tracks
    Given the flag "enableVocationalLearning" is off
    Then solar technician, industrial fitter, field service and gig-worker tracks are absent from discovery
    When an administrator enables the flag
    Then those tracks may be enabled without a code deployment

  @p1 @trust @regression @spec
  Scenario: A vocational class makes no credential or employment promise
    Given a vocational readiness class
    Then its page states that it is not a statutory licence or accredited trade certificate
    And it makes no job, placement or earnings guarantee

  @p1 @security @regression @db
  Scenario: A crafted request cannot bypass the vocational switch
    Given the flag "enableVocationalLearning" is off
    When a Learning Partner submits a class in a vocational vertical directly
    Then the database refuses the write
