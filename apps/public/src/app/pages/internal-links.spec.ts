import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { of } from 'rxjs';
import { GOAL_LANDINGS } from './goal-landing-data';
import { GoalLanding } from './goal-landing';
import { Home } from './home';

const hrefs = (root: HTMLElement) =>
  [...root.querySelectorAll('a[href]')].map(
    (a) => (a.getAttribute('href') ?? '').split('?')[0],
  );

describe('PG-004 internal links', () => {
  it('home links to the home-workout and habit-building guides', async () => {
    TestBed.configureTestingModule({
      imports: [Home],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(Home);
    await fixture.whenStable();
    const links = hrefs(fixture.nativeElement);
    expect(links).toContain('/home-workout');
    expect(links).toContain('/habit-building');
  });

  it('home-workout guide links to squat, push-up and plank once each', async () => {
    const guide = GOAL_LANDINGS.find((g) => g.slug === 'home-workout');
    TestBed.configureTestingModule({
      imports: [GoalLanding],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            data: of({ guide }),
            snapshot: { data: { guide } },
            paramMap: of(convertToParamMap({})),
            queryParamMap: of(convertToParamMap({})),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(GoalLanding);
    await fixture.whenStable();
    const links = hrefs(fixture.nativeElement);
    for (const path of [
      '/exercises/body-squat',
      '/exercises/pushup',
      '/exercises/plank',
    ]) {
      expect(links.filter((l) => l === path)).toHaveLength(1);
    }
  });
});
