import { describe, expect, it } from 'vitest'
import { firstName, hasBengali, initialsOf, safeAvatarUrl, shownName } from '@/lib/account-display'

const user = (displayName: string, email = 'a.b@example.com') => ({ displayName, email })

describe('account display', () => {
  it('falls back to the email name when the profile name is empty', () => {
    expect(shownName(user('  '))).toBe('a.b')
    expect(shownName(user('  Amina   Khan '))).toBe('Amina Khan')
  })

  it('greets by first name', () => {
    expect(firstName(user('Md Sarowar Hossain'))).toBe('Md')
    expect(firstName(user('সারোয়ার হোসেন'))).toBe('সারোয়ার')
  })

  it('builds initials from the first and last word', () => {
    expect(initialsOf(user('Md Sarowar Hossain'))).toBe('MH')
    expect(initialsOf(user('amina'))).toBe('A')
    expect(initialsOf(user(''))).toBe('A')
    expect(initialsOf(user('', '@'))).toBe('?')
  })

  it('never cuts a Bengali letter apart', () => {
    // "স" + "া" is one visible character; the initial must keep the vowel sign.
    expect(initialsOf(user('সা হোসেন'))).toBe('সা')
    expect(initialsOf(user('শ্রী'))).toBe('শ্রী')
    expect(hasBengali('সারোয়ার')).toBe(true)
    expect(hasBengali('Amina')).toBe(false)
  })

  it('accepts only Google picture hosts over https', () => {
    expect(safeAvatarUrl('https://lh3.googleusercontent.com/a/x=s96-c')).toBe('https://lh3.googleusercontent.com/a/x=s96-c')
    expect(safeAvatarUrl('http://lh3.googleusercontent.com/a/x')).toBeNull()
    expect(safeAvatarUrl('https://evil.example.com/a.png')).toBeNull()
    expect(safeAvatarUrl('https://googleusercontent.com.evil.com/a.png')).toBeNull()
    expect(safeAvatarUrl('not a url')).toBeNull()
    expect(safeAvatarUrl(null)).toBeNull()
  })
})
