Pod::Spec.new do |s|
  s.name = 'LiaoranTaskAlarms'
  s.version = '1.0.0'
  s.summary = 'Native task alarms for Liaoran'
  s.description = s.summary
  s.license = { :type => 'Proprietary' }
  s.author = 'Liaoran'
  s.homepage = 'https://liaoran.com'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
end
