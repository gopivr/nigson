import { Directive, ElementRef, Input, Renderer2, OnChanges, SimpleChanges } from '@angular/core';

/** Adds a stable, accessible loading state to action buttons without changing their width. */
@Directive({ selector: 'button[ui-loading]', standalone: true })
export class LoadingButtonDirective implements OnChanges {
  @Input('ui-loading') loading = false;

  private readonly spinner: HTMLElement;

  constructor(private readonly host: ElementRef<HTMLButtonElement>, private readonly renderer: Renderer2) {
    const element = host.nativeElement;
    this.spinner = renderer.createElement('span');
    renderer.addClass(this.spinner, 'ui-loading-spinner');
    renderer.setStyle(this.spinner, 'width', '1em');
    renderer.setStyle(this.spinner, 'height', '1em');
    renderer.setStyle(this.spinner, 'border', '2px solid currentColor');
    renderer.setStyle(this.spinner, 'border-right-color', 'transparent');
    renderer.setStyle(this.spinner, 'border-radius', '50%');
    renderer.addClass(this.spinner, 'animate-spin');
    renderer.setAttribute(this.spinner, 'aria-hidden', 'true');
    renderer.appendChild(element, this.spinner);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['loading']) {
      const element = this.host.nativeElement;
      this.renderer.setAttribute(element, 'aria-busy', String(this.loading));
      if (this.loading) this.renderer.addClass(element, 'ui-button-loading');
      else this.renderer.removeClass(element, 'ui-button-loading');
      this.renderer.setStyle(this.spinner, 'display', this.loading ? 'inline-block' : 'none');
    }
  }
}
