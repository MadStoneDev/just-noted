Pod::Spec.new do |s|
  s.name           = 'BackgroundTime'
  s.version        = '1.0.0'
  s.summary        = 'Asks iOS for background time while JustNoted sends queued changes.'
  s.description    = 'UIApplication beginBackgroundTask / endBackgroundTask for the app going to the background.'
  s.author         = ''
  s.homepage       = 'https://justnoted.app'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,swift}"
end
