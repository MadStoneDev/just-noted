Pod::Spec.new do |s|
  s.name           = 'JnSpeech'
  s.version        = '1.0.0'
  s.summary        = 'Speech to text on the phone with iOS 26 SpeechAnalyzer.'
  s.description    = 'SpeechTranscriber for Speak a note. Nothing is recorded to a file or sent anywhere.'
  s.author         = ''
  s.homepage       = 'https://justnoted.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,swift}"
end
